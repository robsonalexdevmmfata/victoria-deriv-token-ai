/**
 * contracts.ts — Tipos de contrato da Deriv suportados pela Victoria IA.
 *
 * Fontes verificadas:
 * - `contracts_for` na API pública da Deriv (wss://api.derivws.com/trading/v1/options/ws/public):
 *   CALL/PUT e DIGITEVEN/DIGITODD aceitam 1–10 ticks em TODOS os Volatility
 *   (R_10, R_25, R_50, R_75, R_100, 1HZ10V, 1HZ25V, 1HZ50V, 1HZ75V, 1HZ100V).
 *   ACCU, MULTUP e MULTDOWN estão disponíveis nos mesmos símbolos e NÃO têm
 *   duração (contratos abertos até fechar: take profit, stop loss ou venda).
 * - Multiplicadores (`multiplier_range` do MULTUP/MULTDOWN, verificado ao vivo
 *   em 2026-12-07 via `contracts_for`, sem autenticação):
 *   R_10 / 1HZ10V: 400–4000 · R_25 / 1HZ25V: 160–1600 · R_50 / 1HZ50V: 80–800 ·
 *   R_75 / 1HZ75V: 50–500 · R_100 / 1HZ100V: 40–400. O limite varia por
 *   símbolo — o Volatility 100, que o bot opera por padrão, vai só até x400.
 *   O app usa a lista devolvida pela Deriv para o símbolo selecionado, com a
 *   lista estática abaixo como fallback, e nunca envia um multiplicador fora
 *   da lista válida (o `buildProposalParams` trava o valor).
 * - developers.deriv.com (schemas proposal/sell/contract_update):
 *   ACCU usa `growth_rate` (0.01–0.05) + `limit_order` (take_profit e
 *   stop_loss — o schema da proposal aceita ambos para ACCU); valores
 *   abaixo de 0,01 no limit_order podem não ser aceites — nesses casos o
 *   fecho é feito pela venda antecipada do próprio bot, que é o mecanismo
 *   principal;
 *   MULTUP/MULTDOWN usam `multiplier`, `limit_order` (take_profit/stop_loss)
 *   e `cancellation` ("5m"…"60m"); `sell` com `price: 0` vende ao mercado.
 *
 * ⚠️ Nenhum contrato garante lucro. O Acumulador perde TODO o stake se o preço
 * sair da faixa; o Multiplicador pode atingir o stop loss em segundos.
 */

import type { ContractType } from "@/lib/deriv/types";

export type ContractMode = "rise_fall" | "digit" | "accumulator" | "multiplier";

export const CONTRACT_MODES: { id: ContractMode; name: string; description: string }[] = [
  {
    id: "rise_fall",
    name: "Rise / Fall (ticks)",
    description: "Aposta na subida ou descida do preço. Duração de 1 a 10 ticks.",
  },
  {
    id: "digit",
    name: "Dígito Par / Ímpar",
    description: "Aposta no último dígito do preço. Duração de 1 tick.",
  },
  {
    id: "accumulator",
    name: "Acumulador (ACCU)",
    description:
      "Cresce 1–5% por tick dentro da faixa. Perde o stake se a faixa romper. Sem vencimento.",
  },
  {
    id: "multiplier",
    name: "Multiplicador (MULT)",
    description:
      "Só para cima (MULTUP) — entrada imediata, sem análise. Fecha em +0,002 USD. Sem vencimento.",
  },
];

/** Durações em ticks permitidas pela Deriv para CALL/PUT e dígitos (1–10t). */
export const TICK_DURATIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const MIN_TICK_DURATION = 1;
export const MAX_TICK_DURATION = 10;

export function clampTickDuration(n: number): number {
  if (!Number.isFinite(n)) return 5;
  return Math.min(MAX_TICK_DURATION, Math.max(MIN_TICK_DURATION, Math.round(n)));
}

/** Taxas de crescimento do Acumulador: 1%–5% por tick. */
export const GROWTH_RATES = [0.01, 0.02, 0.03, 0.04, 0.05] as const;

/**
 * Multiplicadores válidos por símbolo (`multiplier_range` do MULTUP/MULTDOWN
 * devolvido pelo `contracts_for` da Deriv — verificado ao vivo em 2026-12-07).
 * O limite máximo varia por símbolo: o Volatility 100 vai só até x400.
 */
export const MULTIPLIER_RANGES_BY_SYMBOL: Record<string, readonly number[]> = {
  R_10: [400, 1000, 2000, 3000, 4000],
  R_25: [160, 400, 800, 1200, 1600],
  R_50: [80, 200, 400, 600, 800],
  R_75: [50, 100, 200, 300, 500],
  R_100: [40, 100, 200, 300, 400],
  "1HZ10V": [400, 1000, 2000, 3000, 4000],
  "1HZ25V": [160, 400, 800, 1200, 1600],
  "1HZ50V": [80, 200, 400, 600, 800],
  "1HZ75V": [50, 100, 200, 300, 500],
  "1HZ100V": [40, 100, 200, 300, 400],
};

/**
 * Multiplicadores oferecidos quando o símbolo não está na tabela acima
 * (fallback). É a lista válida do Volatility 100 (símbolo padrão do bot).
 */
export const MULTIPLIERS = [100, 200, 300, 400] as const;

/** Maior multiplicador válido no símbolo padrão (Volatility 100). */
export const DEFAULT_MULTIPLIER = 400;

/** Lista de multiplicadores válidos para um símbolo (tabela ou fallback). */
export function multipliersForSymbol(symbol: string): readonly number[] {
  return MULTIPLIER_RANGES_BY_SYMBOL[symbol] ?? MULTIPLIERS;
}

/**
 * Trava um multiplicador na lista válida: o maior valor válido ≤ o pedido;
 * se nenhum for ≤ o pedido, o menor válido; valor inválido → padrão (400).
 * O bot nunca envia à Deriv um multiplicador fora da lista válida.
 */
export function clampMultiplier(value: number, allowed: readonly number[]): number {
  if (!Number.isFinite(value)) return DEFAULT_MULTIPLIER;
  if (allowed.length === 0) return DEFAULT_MULTIPLIER;
  const sorted = [...allowed].sort((a, b) => a - b);
  let best = sorted[0]!;
  for (const m of sorted) {
    if (m <= value) best = m;
    else break;
  }
  return best;
}

/** Janelas de cancelamento do Multiplicador (a Deriv devolve o stake se cancelar dentro do prazo). */
export const CANCELLATION_OPTIONS: { value: string | null; label: string }[] = [
  { value: null, label: "Sem cancelamento" },
  { value: "5m", label: "5 minutos" },
  { value: "10m", label: "10 minutos" },
  { value: "15m", label: "15 minutos" },
  { value: "30m", label: "30 minutos" },
  { value: "60m", label: "60 minutos" },
];

export interface ContractConfig {
  /** Duração em ticks (1–10) para Rise/Fall. Dígito usa sempre 1. */
  tickDuration: number;
  /** Taxa de crescimento do Acumulador (0.01–0.05). */
  growthRate: number;
  /** Lucro em USD que fecha o Acumulador (take profit stop). */
  accuTakeProfit: number;
  /**
   * Perda em USD que fecha o Acumulador (margem stop loss). Padrão 0,001:
   * qualquer tick negativo mínimo já fecha com micro-perda — é o valor
   * pedido pelo Alex. O fecho é feito pela venda antecipada do bot a cada
   * tick; no `limit_order` nativo só vai se for >= 0,01 (ver
   * `buildProposalParams`), como o TP do Multiplicador.
   */
  accuStopLoss: number;
  /** Multiplicador (40–4000 conforme o símbolo; R_100: 40–400). */
  multiplier: number;
  /** Lucro em USD que vende o Multiplicador antecipado (ex.: 0.002). */
  multTakeProfit: number;
  /** Perda em USD que vende o Multiplicador antecipado. */
  multStopLoss: number;
  /** Janela de cancelamento do Multiplicador ("5m"…"60m") ou null. */
  cancellation: string | null;
  /** Vender cedo (bot) quando atingir o take profit ou o stop loss. */
  earlySell: boolean;
  /** Trailing stop do Smart Profit Guardian (Multiplicador). */
  multTrailingEnabled: boolean;
  /** Lucro a partir do qual o piso de saída começa a subir. */
  multTrailingTrigger: number;
  /** Recuo máximo admitido a partir do pico antes de fechar. */
  multTrailingGiveback: number;
}

/**
 * Configuração padrão = configuração atual do utilizador (preservada):
 * MULT x400 (máximo válido no Volatility 100), TP 0,002, SL 0,50, venda
 * antecipada automática. No Multiplicador o bot só abre para cima (MULTUP).
 * ACCU: TP Stop 0,21 USD (fecho rápido — as ordens chegavam a +0,30 e
 * depois rompiam a faixa e perdiam o stake inteiro; com 0,21 o bot vende
 * o lucro antes da reversão) e Margem Stop Loss 0,001. Crescimento padrão
 * 1% (barreira mais larga, duração máx 250 ticks) — a taxa NÃO muda o
 * valor apostado (stake), só a velocidade do lucro e a barreira.
 */
export const DEFAULT_CONTRACT_CONFIG: ContractConfig = {
  tickDuration: 5,
  growthRate: 0.01,
  accuTakeProfit: 0.21,
  accuStopLoss: 0.001,
  multiplier: 400,
  multTakeProfit: 0.002,
  multStopLoss: 0.5,
  cancellation: null,
  earlySell: true,
  multTrailingEnabled: true,
  multTrailingTrigger: 0.002,
  multTrailingGiveback: 0.001,
};

/**
 * Take profit mínimo enviado no `limit_order` nativo da Deriv. Valores
 * abaixo disto (ex.: 0,002) podem não ser aceites pela API — nesses casos o
 * fecho é feito pela venda antecipada do próprio bot, que é o mecanismo
 * principal para o alvo; o `limit_order` fica só com o stop loss.
 */
export const MIN_LIMIT_TAKE_PROFIT = 0.01;

/**
 * Direção do sinal (CALL/PUT) → tipo de contrato do modo selecionado.
 * No Multiplicador só se abre para cima: qualquer direção vira MULTUP.
 */
export function mapSignalToContract(direction: "CALL" | "PUT", mode: ContractMode): ContractType {
  if (mode === "multiplier") return "MULTUP";
  return direction;
}

/**
 * Monta o payload da `proposal` da Deriv conforme o modo de contrato.
 * - Rise/Fall e Dígito: duração em ticks (`duration_unit: "t"`).
 * - Acumulador: `growth_rate` + `limit_order.take_profit`, sem duração.
 * - Multiplicador: `multiplier` + `limit_order` (TP/SL) + `cancellation`
 *   opcional; `duration_unit: "s"` é exigido pela API nova mesmo sem duração.
 */
export function buildProposalParams(args: {
  mode: ContractMode;
  direction: ContractType;
  stake: number;
  currency: string;
  symbol: string;
  contract: ContractConfig;
}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    proposal: 1,
    amount: args.stake,
    basis: "stake",
    currency: args.currency,
    underlying_symbol: args.symbol,
  };
  switch (args.mode) {
    case "accumulator": {
      // A Deriv aceita stop_loss no limit_order do ACCU (schema da
      // proposal: limit_order vale para MULTUP, MULTDOWN e ACCU). Mas um
      // stop muito pequeno (ex.: o padrão 0,001) pode não ser aceite no
      // limit_order nativo — nesse caso só vai o take profit, e o fecho
      // pela margem é feito pela venda antecipada do bot a cada tick
      // (mecanismo principal, igual ao TP de 0,002 do Multiplicador).
      const stopLoss =
        args.contract.accuStopLoss >= MIN_LIMIT_TAKE_PROFIT ? args.contract.accuStopLoss : undefined;
      return {
        ...base,
        contract_type: "ACCU",
        growth_rate: args.contract.growthRate,
        limit_order: {
          take_profit: args.contract.accuTakeProfit,
          ...(stopLoss !== undefined ? { stop_loss: stopLoss } : {}),
        },
      };
    }
    case "multiplier": {
      // No Multiplicador só se abre para cima (MULTUP) — a direção recebida
      // é ignorada aqui: última linha de defesa contra uma ordem de descida.
      const type = "MULTUP" as const;
      // O multiplicador é travado na lista válida do símbolo — a Deriv
      // rejeitaria a ordem com um valor fora da lista (ex.: x500 no R_100,
      // cujo máximo é x400). Última linha de defesa: mesmo uma configuração
      // antiga guardada com x500/x1000 chega aqui já corrigida para x400.
      const multiplier = clampMultiplier(args.contract.multiplier, multipliersForSymbol(args.symbol));
      // Take profit muito pequeno (ex.: 0,002) pode não ser aceite no
      // limit_order nativo — nesse caso só vai o stop loss, e o fecho pelo
      // alvo é feito pela venda antecipada do bot (mecanismo principal).
      const takeProfit =
        args.contract.multTakeProfit >= MIN_LIMIT_TAKE_PROFIT ? args.contract.multTakeProfit : undefined;
      return {
        ...base,
        contract_type: type,
        duration_unit: "s",
        multiplier,
        limit_order: {
          ...(takeProfit !== undefined ? { take_profit: takeProfit } : {}),
          stop_loss: args.contract.multStopLoss,
        },
        ...(args.contract.cancellation ? { cancellation: args.contract.cancellation } : {}),
      };
    }
    case "digit":
      return { ...base, contract_type: args.direction, duration: 1, duration_unit: "t" };
    case "rise_fall":
    default:
      return {
        ...base,
        contract_type: args.direction,
        duration: clampTickDuration(args.contract.tickDuration),
        duration_unit: "t",
      };
  }
}

/**
 * Venda antecipada (bot): true quando o lucro atingiu a meta de take profit
 * ou a perda atingiu o stop loss. É a segunda camada de proteção — a Deriv
 * já fecha sozinha pelo `limit_order`, mas o bot vende na hora que vê o
 * lucro, sem esperar pelo próximo tick.
 */
export function shouldEarlySell(
  profit: number,
  takeProfit: number | null,
  stopLoss: number | null,
  enabled: boolean,
): boolean {
  if (!enabled) return false;
  if (takeProfit != null && profit >= takeProfit) return true;
  if (stopLoss != null && profit <= -stopLoss) return true;
  return false;
}

/**
 * Fecho rápido do Acumulador (TP Stop 0,21 por padrão): a venda
 * antecipada corre a cada tick e fecha assim que o P/L atinge o valor
 * configurado — 0,209 não fecha, 0,21 fecha. O valor é o que o utilizador
 * digitou no campo "Take Profit Stop (USD)": mudar o campo muda o fecho,
 * sem precisar de reiniciar nada (o hook lê o valor atual a cada tick).
 */

export function contractModeLabel(mode: ContractMode): string {
  return CONTRACT_MODES.find((m) => m.id === mode)?.name ?? mode;
}
