/**
 * guardian.ts — Smart Profit Guardian (contratos MULT abertos).
 *
 * Acompanha continuamente o contrato aberto e decide segurar ou vender:
 * - Take Profit: fecha quando o lucro atinge o alvo configurado.
 * - Stop Loss: proteção dura de capital — fecha ao atingir a perda máxima.
 * - Trailing stop financeiro: quando o lucro cresce, o piso de saída sobe
 *   junto; se o lucro recuar a partir do pico, fecha pelo piso.
 * - Perda de momentum: lucro a cair várias atualizações seguidas e muito
 *   abaixo do pico → fecha para proteger o que resta.
 *
 * Regra do utilizador (Multiplicador): se a posição estiver negativa, o bot
 * AGUARDA a recuperação — não fecha no negativo por oscilação. Só o Stop
 * Loss fecha no negativo. O alvo de lucro é +US$ 0,002 (0,20 centavos):
 * com multiplicador x400, um único tick favorável já dá cerca de US$ 0,008,
 * por isso o fecho acontece praticamente no primeiro tick favorável.
 *
 * Precisão: o lucro é comparado SEM arredondar para 2 casas (o alvo
 * 0,002 desapareceria com round2). Usa-se uma tolerância de 1e-9.
 */

export type CloseReason =
  | "take_profit"
  | "stop_loss"
  | "trailing_stop"
  | "momentum_loss"
  | "expired"
  | "manual"
  | "barrier_exit";

/**
 * Rótulos genéricos (sem valores). Os painéis e o diário devem usar
 * `closeReasonLabel` com os valores configurados, para o rótulo mostrar
 * sempre o TP Stop / Stop Loss real (ex.: "TP Stop +0,21") em vez de um
 * valor fixo desatualizado.
 */
export const CLOSE_REASON_LABELS: Record<CloseReason, string> = {
  take_profit: "Take Profit",
  stop_loss: "Stop Loss",
  trailing_stop: "Trailing stop",
  momentum_loss: "Perda de momentum",
  expired: "Contrato expirado",
  manual: "Fechado manualmente",
  barrier_exit: "Saída antecipada — perto da barreira",
};

/**
 * Rótulo do motivo do fecho com os valores reais configurados (dinâmico).
 * No Acumulador mostra o TP Stop e a Margem Stop Loss atuais; no
 * Multiplicador, o Take Profit e o Stop Loss atuais. Sem valores, usa os
 * padrões do Multiplicador (TP 0,002 / SL 0,50).
 */
export function closeReasonLabel(
  reason: CloseReason,
  opts?: { takeProfit?: number | undefined; stopLoss?: number | undefined; mode?: "accumulator" | "multiplier" },
): string {
  const mode = opts?.mode ?? "multiplier";
  const tp = opts?.takeProfit ?? 0.002;
  const sl = opts?.stopLoss ?? 0.5;
  switch (reason) {
    case "take_profit":
      return mode === "accumulator" ? `TP Stop +${tp.toFixed(2)}` : `Take Profit +${tp.toFixed(3)}`;
    case "stop_loss":
      return mode === "accumulator" ? `Margem Stop Loss -${sl.toFixed(3)}` : `Stop Loss -${sl.toFixed(2)}`;
    case "trailing_stop":
      return "Trailing stop";
    case "momentum_loss":
      return "Perda de momentum";
    case "expired":
      return "Contrato expirado";
    case "manual":
      return "Fechado manualmente";
    case "barrier_exit":
      return "Saída antecipada — perto da barreira";
  }
}

export interface GuardianConfig {
  /** Alvo de lucro em USD (padrão do Multiplicador: 0,002). */
  takeProfit: number;
  /** Perda máxima em USD (proteção dura: 0,50). */
  stopLoss: number;
  trailingEnabled: boolean;
  /** Lucro a partir do qual o piso de saída começa a subir. */
  trailingTrigger: number;
  /** Recuo máximo admitido a partir do pico antes de fechar. */
  trailingGiveback: number;
}

export const DEFAULT_GUARDIAN_CONFIG: GuardianConfig = {
  takeProfit: 0.002,
  stopLoss: 0.5,
  trailingEnabled: true,
  trailingTrigger: 0.002,
  trailingGiveback: 0.001,
};

/** Tolerância para comparar lucros em USD sem perder os 0,002. */
const EPS = 1e-9;

/**
 * Piso de saída do trailing stop: 0 até o lucro atingir o gatilho; depois,
 * pico − recuo (nunca abaixo de 0, nunca desce).
 */
export function guardianFloor(peakProfit: number, cfg: GuardianConfig): number {
  if (!cfg.trailingEnabled) return 0;
  if (peakProfit < cfg.trailingTrigger - EPS) return 0;
  // Piso é dinheiro: 4 casas para não propagar erro de vírgula flutuante.
  return Math.max(0, Math.round((peakProfit - cfg.trailingGiveback) * 10000) / 10000);
}

export interface GuardianDecision {
  action: "hold" | "sell";
  reason: string;
  closeReason: CloseReason | null;
  /** Piso de saída atual (trailing). */
  floor: number;
}

/**
 * Decisão do guardian para um contrato MULT aberto.
 * `declines` = nº de atualizações seguidas em que o lucro caiu.
 * Negativo: só o Stop Loss fecha — aguarda a recuperação.
 */
export function guardianDecision(
  profit: number,
  peakProfit: number,
  declines: number,
  cfg: GuardianConfig,
): GuardianDecision {
  const floor = guardianFloor(peakProfit, cfg);

  // Stop Loss: proteção dura — fecha mesmo em recuperação.
  if (profit <= -cfg.stopLoss + EPS) {
    return {
      action: "sell",
      reason: `Stop loss atingido (${profit.toFixed(3)} ≤ -${cfg.stopLoss.toFixed(2)})`,
      closeReason: "stop_loss",
      floor,
    };
  }
  // Negativo (sem SL): aguardar a recuperação — não fechar por oscilação.
  if (profit < 0) {
    return { action: "hold", reason: `Negativo (${profit.toFixed(3)}) — a aguardar recuperação`, closeReason: null, floor };
  }
  // Take Profit: alvo de +0,002.
  if (profit + EPS >= cfg.takeProfit) {
    return {
      action: "sell",
      reason: `Atingiu +${cfg.takeProfit.toFixed(3)} (lucro ${profit.toFixed(3)})`,
      closeReason: "take_profit",
      floor,
    };
  }
  // Trailing stop: lucro recuou do pico até ao piso.
  if (floor > 0 && profit + EPS <= floor) {
    return {
      action: "sell",
      reason: `Trailing stop: lucro recuou do pico ${peakProfit.toFixed(3)} para ${profit.toFixed(3)} (piso ${floor.toFixed(3)})`,
      closeReason: "trailing_stop",
      floor,
    };
  }
  // Perda de momentum: 3+ quedas seguidas e queda ≥ 50% do pico, ainda positivo.
  if (declines >= 3 && peakProfit > 0 && profit < peakProfit * 0.5) {
    return {
      action: "sell",
      reason: `Perda de momentum: lucro caiu de ${peakProfit.toFixed(3)} para ${profit.toFixed(3)} em ${declines} atualizações`,
      closeReason: "momentum_loss",
      floor,
    };
  }
  return {
    action: "hold",
    reason: `A acompanhar — lucro ${profit.toFixed(3)} · pico ${peakProfit.toFixed(3)} · piso ${floor.toFixed(3)}`,
    closeReason: null,
    floor,
  };
}
