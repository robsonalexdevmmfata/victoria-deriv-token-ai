import type { ContractType } from "@/lib/deriv/types";
import { lastDigit } from "./digits";
import type { PricePoint, Signal } from "./strategies";

export type AiDecision = ContractType | "SKIP";

export interface AiVerdict {
  decision: AiDecision;
  /** 0–100: how sure the AI is about its decision. */
  confidence: number;
  reason: string;
  /** True when the AI could not be reached (the trade is then skipped). */
  failed?: boolean;
}

/** After the AI refuses (or fails), wait this long before asking again for a new entry. */
export const AI_COOLDOWN_MS = 8_000;

/**
 * The robot only buys when the AI picks exactly the same contract as the
 * trade that will be placed and is at least as confident as the user's AI
 * minimum. No verdict = no trade.
 * `tradeType` is the contract that will actually be bought (ex.: a momentum
 * CALL becomes MULTUP no modo Multiplicador); quando omitido usa o
 * contractType do sinal.
 */
export function aiAllows(
  signal: Signal,
  verdict: AiVerdict | null,
  minAiConfidence: number,
  tradeType?: ContractType,
): boolean {
  if (!signal.contractType || !verdict || verdict.failed) return false;
  const expected = tradeType ?? signal.contractType;
  return verdict.decision === expected && verdict.confidence >= minAiConfidence;
}

export function canAskAi(lastRejectedAt: number | null, now: number, cooldownMs = AI_COOLDOWN_MS): boolean {
  return lastRejectedAt == null || now - lastRejectedAt >= cooldownMs;
}

/**
 * Entrada decidida pela IA (modo Multiplicador): a IA é quem decide QUANDO
 * entrar — mas a direção é sempre para cima (MULTUP). Um veredito MULTDOWN
 * (descida) nunca abre ordem: é tratado como SKIP, porque no Multiplicador
 * o bot só abre para cima. Devolve "MULTUP" só quando a IA aprovou a subida
 * com confiança igual ou superior ao mínimo do modo; caso contrário null
 * (sem entrada). Não há sinal por ticks neste caminho.
 */
export function aiDecisionAllows(
  verdict: AiVerdict | null,
  minConfidence: number,
): "MULTUP" | null {
  if (!verdict || verdict.failed) return null;
  if (verdict.decision !== "MULTUP") return null;
  if (verdict.confidence < minConfidence) return null;
  return "MULTUP";
}

export interface MarketSummary {
  quotes: number[];
  ups: number;
  downs: number;
  lastDigits: number[];
  evenShare: number;
  avgAbsMove: number;
}

/** Compact view of recent ticks sent to the AI (keeps requests small and fast). */
export function summarizeTicks(points: PricePoint[], count = 40): MarketSummary {
  const slice = points.slice(-count);
  let ups = 0;
  let downs = 0;
  let moveSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const d = slice[i]!.quote - slice[i - 1]!.quote;
    if (d > 0) ups++;
    else if (d < 0) downs++;
    moveSum += Math.abs(d);
  }
  const digits = slice.map((p) => lastDigit(p.quote, p.pipSize));
  const even = digits.filter((d) => d % 2 === 0).length;
  return {
    quotes: slice.map((p) => p.quote),
    ups,
    downs,
    lastDigits: digits.slice(-20),
    evenShare: digits.length ? Math.round((even / digits.length) * 100) : 0,
    avgAbsMove: slice.length > 1 ? Number((moveSum / (slice.length - 1)).toFixed(5)) : 0,
  };
}
