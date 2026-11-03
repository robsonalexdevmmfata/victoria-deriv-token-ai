export interface RiskConfig {
  stake: number;
  takeProfit: number;
  stopLoss: number;
  maxConsecutiveLosses: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
}

export interface SessionStats {
  totalPnl: number;
  consecutiveLosses: number;
}

export interface StartCheckInput {
  token: string;
  appId: string;
  connected: boolean;
  authenticated: boolean;
  risk: RiskConfig;
}

/** Returns a list of reasons the bot cannot start (empty = OK). */
export function validateStart(input: StartCheckInput): string[] {
  const errors: string[] = [];
  const { risk } = input;
  if (!input.token.trim()) errors.push("Insira o Token de API da Deriv.");
  if (!input.appId.trim()) errors.push("Insira o App ID da Deriv.");
  if (input.token.trim() && input.appId.trim() && !input.authenticated)
    errors.push("Ligue a conta antes de iniciar o bot.");
  else if (input.authenticated && !input.connected) errors.push("A ligação à Deriv está em baixo.");
  if (!(risk.stake >= 0.35)) errors.push("A entrada mínima é 0,35 USD.");
  if (!(risk.takeProfit > 0)) errors.push("Defina uma Meta de Lucro (Take Profit) maior que zero.");
  if (!(risk.stopLoss > 0)) errors.push("Defina um Limite de Perda (Stop Loss) maior que zero.");
  if (!(risk.maxConsecutiveLosses >= 1)) errors.push("O limite de perdas consecutivas tem de ser pelo menos 1.");
  if (risk.martingaleEnabled && !(risk.martingaleMultiplier > 1))
    errors.push("O multiplicador Martingale tem de ser maior que 1.");
  return errors;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Stake for the next trade: base stake, or multiplied after a loss when Martingale is on. */
export function nextStake(risk: RiskConfig, lastStake: number | null, lastWasLoss: boolean): number {
  if (!risk.martingaleEnabled || !lastWasLoss || lastStake == null) return round2(risk.stake);
  return round2(lastStake * risk.martingaleMultiplier);
}

export type StopReason = "take_profit" | "stop_loss" | "consecutive_losses" | "stake_exceeds_stop_loss";

/** Decide whether the session must stop before placing the next trade. */
export function stopReason(risk: RiskConfig, stats: SessionStats, upcomingStake: number): StopReason | null {
  if (stats.totalPnl >= risk.takeProfit) return "take_profit";
  if (stats.totalPnl <= -risk.stopLoss) return "stop_loss";
  if (stats.consecutiveLosses >= risk.maxConsecutiveLosses) return "consecutive_losses";
  // Never risk a stake that could push the session past the stop loss.
  if (stats.totalPnl - upcomingStake < -risk.stopLoss) return "stake_exceeds_stop_loss";
  return null;
}

export const STOP_MESSAGES: Record<StopReason, string> = {
  take_profit: "Meta de lucro atingida — bot parado.",
  stop_loss: "Limite de perda atingido — bot parado.",
  consecutive_losses: "Disjuntor: limite de perdas consecutivas atingido — bot parado.",
  stake_exceeds_stop_loss: "A próxima entrada ultrapassaria o Stop Loss — bot parado.",
};
