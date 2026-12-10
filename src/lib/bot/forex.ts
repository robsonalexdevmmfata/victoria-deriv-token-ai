import { dailyStopReason, stopReason, withinSchedule, type RiskConfig, type SessionStats } from "./risk";

export const FOREX_DURATIONS = [1, 2, 5] as const;
export const FOREX_ENTRY_WINDOW_SEC = 15;

/** Only the immediately preceding closed M1 candle can qualify an entry. */
export function freshForexCandle(epoch: number | null, nowSec: number): boolean {
  if (epoch == null || !Number.isFinite(epoch)) return false;
  const age = nowSec - (epoch + 60);
  return age >= 0 && age <= FOREX_ENTRY_WINDOW_SEC;
}

export function forexRiskReason(input: {
  risk: RiskConfig;
  stats: SessionStats;
  dailyPnl: number;
  balance: number | null;
  openStakes: number[];
  sameSymbolOpen: boolean;
  paused: boolean;
  now?: Date;
}): string | null {
  const { risk: r, stats, openStakes } = input;
  if (!Number.isFinite(r.stake) || r.stake < 1 || !Number.isFinite(r.maxStake ?? r.stake) || r.stake > (r.maxStake ?? r.stake))
    return "Entrada inválida ou acima do máximo por ordem.";
  if (!(r.takeProfit > 0) || !(r.stopLoss > 0) || !(r.dailyLossLimit == null || r.dailyLossLimit > 0) || !(r.dailyProfitGoal == null || r.dailyProfitGoal > 0))
    return "Defina os limites de lucro e perda antes de operar.";
  if (input.sameSymbolOpen) return "Já há uma ordem aberta neste mercado.";
  const max = r.maxOpenTrades ?? 1;
  if (!Number.isFinite(max) || max < 1 || openStakes.length >= max) return "Limite de ordens simultâneas atingido.";
  if (input.paused || stats.consecutiveLosses >= r.maxConsecutiveLosses) return "Pausa após perdas consecutivas.";
  if (r.scheduleEnabled && !withinSchedule(r.scheduleStart, r.scheduleEnd, input.now)) return "Fora do horário de operação.";
  if (input.balance == null || !Number.isFinite(input.balance) || input.balance < r.stake) return "Saldo insuficiente ou ainda não confirmado.";
  const exposure = openStakes.reduce((sum, stake) => sum + stake, 0) + r.stake;
  const daily = dailyStopReason(r, input.dailyPnl);
  if (daily === "daily_profit_goal") return "Meta diária de lucro atingida.";
  if (daily === "daily_loss_limit") return "Limite de perda do dia atingido.";
  if (r.dailyLossLimit != null && input.dailyPnl - exposure < -r.dailyLossLimit) return "A entrada ultrapassaria o limite de perda do dia.";
  if (stopReason(r, stats, exposure)) return "Limite de lucro ou perda da sessão atingido.";
  return null;
}