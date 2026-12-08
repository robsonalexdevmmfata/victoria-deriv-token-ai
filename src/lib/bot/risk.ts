export interface RiskConfig {
  stake: number;
  takeProfit: number;
  stopLoss: number;
  maxConsecutiveLosses: number;
  /** Minutos de pausa após atingir o limite de perdas seguidas (retoma sozinho). */
  lossCooldownMinutes?: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  /** Entrada máxima por operação (teto do Martingale). */
  maxStake?: number;
  /** Nº máximo de operações simultâneas (1 por padrão no MULT). */
  maxOpenTrades?: number;
  /** Meta diária de lucro em USD — o bot para o dia ao atingir. */
  dailyProfitGoal?: number;
  /** Perda máxima do dia em USD — o bot para o dia ao atingir. */
  dailyLossLimit?: number;
  /** Operar só dentro da janela de horas. */
  scheduleEnabled?: boolean;
  /** Início da janela (HH:MM, hora local). */
  scheduleStart?: string;
  /** Fim da janela (HH:MM, hora local). */
  scheduleEnd?: string;
}

export const DEFAULT_RISK: RiskConfig = {
  stake: 1,
  takeProfit: 10,
  stopLoss: 10,
  maxConsecutiveLosses: 3,
  lossCooldownMinutes: 10,
  // Martingale DESLIGADO por padrão: aumentar a entrada após perder é a
  // forma mais rápida de perder a conta. Só ative se compreender o risco.
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  maxStake: 10,
  maxOpenTrades: 1,
  dailyProfitGoal: 10,
  dailyLossLimit: 10,
  scheduleEnabled: false,
  scheduleStart: "09:00",
  scheduleEnd: "17:00",
};

export interface SessionStats {
  totalPnl: number;
  consecutiveLosses: number;
}

export interface StartCheckInput {
  appId: string;
  connected: boolean;
  authenticated: boolean;
  risk: RiskConfig;
}

/** "HH:MM" → minutos desde a meia-noite, ou null se inválido. */
export function parseHHMM(value: string | undefined | null): number | null {
  if (!value) return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!m || m[1] == null || m[2] == null) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * true quando `now` está dentro da janela [start, end).
 * Janelas que cruzam a meia-noite (ex.: 22:00–02:00) também funcionam.
 * Sem janela válida = sem restrição (true).
 */
export function withinSchedule(
  start: string | undefined,
  end: string | undefined,
  now = new Date(),
): boolean {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  if (s == null || e == null || s === e) return true;
  const mins = now.getHours() * 60 + now.getMinutes();
  if (s < e) return mins >= s && mins < e;
  return mins >= s || mins < e;
}

/** Chave do dia em hora local ("YYYY-MM-DD") — para a meta diária. */
export function dayKeyLocal(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Returns a list of reasons the bot cannot start (empty = OK). */
export function validateStart(input: StartCheckInput): string[] {
  const errors: string[] = [];
  const { risk } = input;
  if (!input.appId.trim()) errors.push("App ID não configurado no servidor (DERIV_APP_ID).");
  if (input.appId.trim() && !input.authenticated)
    errors.push("Ligue a conta antes de iniciar o bot.");
  else if (input.authenticated && !input.connected) errors.push("A ligação à Deriv está em baixo.");
  if (!(risk.stake >= 1)) errors.push("A entrada mínima é 1 USD.");
  if (risk.maxStake != null && !(risk.maxStake >= risk.stake))
    errors.push("A entrada máxima tem de ser maior ou igual à entrada inicial.");
  if (!(risk.takeProfit > 0)) errors.push("Defina uma Meta de Lucro (Take Profit) maior que zero.");
  if (!(risk.stopLoss > 0)) errors.push("Defina um Limite de Perda (Stop Loss) maior que zero.");
  if (risk.dailyProfitGoal != null && !(risk.dailyProfitGoal > 0))
    errors.push("A meta diária de lucro tem de ser maior que zero.");
  if (risk.dailyLossLimit != null && !(risk.dailyLossLimit > 0))
    errors.push("A perda máxima do dia tem de ser maior que zero.");
  if (!(risk.maxConsecutiveLosses >= 1)) errors.push("O limite de perdas consecutivas tem de ser pelo menos 1.");
  if (risk.lossCooldownMinutes != null && !(risk.lossCooldownMinutes >= 1))
    errors.push("A pausa após perdas tem de ser pelo menos 1 minuto.");
  if (risk.martingaleEnabled && !(risk.martingaleMultiplier > 1))
    errors.push("O multiplicador Martingale tem de ser maior que 1.");
  if (risk.scheduleEnabled) {
    const s = parseHHMM(risk.scheduleStart);
    const e = parseHHMM(risk.scheduleEnd);
    if (s == null || e == null) errors.push("Horário de operação inválido — use HH:MM (ex.: 09:00).");
    else if (s === e) errors.push("O início e o fim do horário de operação não podem ser iguais.");
  }
  return errors;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Stake for the next trade: base stake, or multiplied after a loss when Martingale is on (limitado pela entrada máxima). */
export function nextStake(risk: RiskConfig, lastStake: number | null, lastWasLoss: boolean): number {
  let stake = risk.stake;
  if (risk.martingaleEnabled && lastWasLoss && lastStake != null) {
    stake = lastStake * risk.martingaleMultiplier;
  }
  if (risk.maxStake != null) stake = Math.min(stake, risk.maxStake);
  return round2(stake);
}

export type StopReason = "take_profit" | "stop_loss" | "stake_exceeds_stop_loss" | "daily_profit_goal" | "daily_loss_limit";

/** Decide whether the session must stop before placing the next trade. */
export function stopReason(risk: RiskConfig, stats: SessionStats, upcomingStake: number): StopReason | null {
  if (stats.totalPnl >= risk.takeProfit) return "take_profit";
  if (stats.totalPnl <= -risk.stopLoss) return "stop_loss";
  // Never risk a stake that could push the session past the stop loss.
  if (stats.totalPnl - upcomingStake < -risk.stopLoss) return "stake_exceeds_stop_loss";
  return null;
}

/**
 * Pausa por perdas seguidas (não para a sessão): ao atingir o limite, o bot
 * faz uma pausa de `lossCooldownMinutes` e retoma sozinho com o contador de
 * perdas a zero. A trava final continua a ser a perda máxima do dia.
 */
export function shouldPauseAfterLosses(consecutiveLosses: number, maxConsecutiveLosses: number): boolean {
  return consecutiveLosses >= Math.max(1, maxConsecutiveLosses);
}

/** Instante (ms) em que termina a pausa. */
export function pauseUntilMs(nowMs: number, cooldownMinutes: number | undefined): number {
  const minutes = Number.isFinite(cooldownMinutes) && (cooldownMinutes ?? 0) > 0 ? cooldownMinutes! : 10;
  return nowMs + minutes * 60_000;
}

/** true enquanto a pausa estiver ativa. */
export function isPaused(pausedUntilMs: number | null, nowMs: number): boolean {
  return pausedUntilMs != null && nowMs < pausedUntilMs;
}

/** true quando ainda cabe uma nova operação (limite de simultâneas). */
export function canOpenNewTrade(openCount: number, maxOpenTrades: number | undefined): boolean {
  const max = Number.isFinite(maxOpenTrades) && (maxOpenTrades ?? 0) >= 1 ? maxOpenTrades! : 1;
  return openCount < max;
}

/**
 * Atraso técnico mínimo (ms) entre o fecho de uma ordem e a abertura da
 * próxima no Multiplicador — anti-duplicata e anti-spam da API. Não é
 * análise: é só o tempo para a Deriv confirmar o fecho.
 */
export const REOPEN_DELAY_MS = 1500;

/** true quando já passou o atraso técnico desde o último fecho (ou nunca houve fecho). */
export function canReopen(lastCloseAtMs: number | null, nowMs: number, delayMs = REOPEN_DELAY_MS): boolean {
  if (lastCloseAtMs == null) return true;
  return nowMs - lastCloseAtMs >= delayMs;
}

/** Decide whether the DAY must stop (meta diária atingida). */
export type DailyStopReason = "daily_profit_goal" | "daily_loss_limit";

export function dailyStopReason(risk: RiskConfig, dailyPnl: number): DailyStopReason | null {
  if (risk.dailyProfitGoal != null && dailyPnl >= risk.dailyProfitGoal) return "daily_profit_goal";
  if (risk.dailyLossLimit != null && dailyPnl <= -risk.dailyLossLimit) return "daily_loss_limit";
  return null;
}

export const STOP_MESSAGES: Record<StopReason | DailyStopReason, string> = {
  take_profit: "Meta de lucro atingida — bot parado.",
  stop_loss: "Limite de perda atingido — bot parado.",
  stake_exceeds_stop_loss: "A próxima entrada ultrapassaria o Stop Loss — bot parado.",
  daily_profit_goal: "Meta diária de lucro atingida — bot parado para hoje.",
  daily_loss_limit: "Perda máxima do dia atingida — bot parado para hoje.",
};
