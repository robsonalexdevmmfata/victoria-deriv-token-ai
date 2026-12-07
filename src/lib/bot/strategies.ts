import type { ContractType } from "@/lib/deriv/types";
import type { ContractMode } from "./contracts";
import { lastDigit } from "./digits";

export type StrategyId = "bollinger" | "even_odd" | "momentum" | "accumulator";

export const STRATEGIES: { id: StrategyId; name: string; description: string }[] = [
  {
    id: "bollinger",
    name: "Reversão à Média (Rompimento de Bollinger)",
    description: "Quando o preço fecha fora das bandas (2σ), aposta no regresso à média. RISE/FALL · ticks.",
  },
  {
    id: "even_odd",
    name: "Frequência de Dígitos Pares/Ímpares",
    description: "Segue o lado (par ou ímpar) dominante nos últimos dígitos. DÍGITO · 1 tick.",
  },
  {
    id: "momentum",
    name: "Tendência / Momentum (Ticks Consecutivos)",
    description: "Após 3+ ticks seguidos na mesma direção, segue a tendência. RISE/FALL · ticks.",
  },
  {
    id: "accumulator",
    name: "Faixa Estreita (Acumulador)",
    description:
      "Entra quando o preço está parado numa faixa estreita e a volatilidade está a acalmar — ideal para o ACCU crescer tick a tick. ACUMULADOR · sem vencimento.",
  },
];

/** Estratégias compatíveis com cada modo de contrato. */
export const STRATEGIES_BY_MODE: Record<ContractMode, StrategyId[]> = {
  rise_fall: ["bollinger", "momentum"],
  digit: ["even_odd"],
  accumulator: ["accumulator"],
  multiplier: ["bollinger", "momentum"],
};

export interface Signal {
  contractType: ContractType | null;
  /** 0–99 score from the statistical filter. */
  confidence: number;
  reason: string;
  /** Duração em ticks (0 = sem vencimento: ACCU e MULT). */
  duration: number;
}

export interface PricePoint {
  quote: number;
  pipSize: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const none = (reason: string, duration = 5): Signal => ({ contractType: null, confidence: 0, reason, duration });

export function bollinger(prices: number[], duration = 5): Signal {
  if (prices.length < 10) return none("A recolher ticks…", duration);
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const variance = prices.reduce((a, b) => a + (b - mean) ** 2, 0) / prices.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return none("Mercado sem variação", duration);
  const last = prices[prices.length - 1]!;
  const z = (last - mean) / sd;
  // z = 2 → 75%, z = 3 → 99% (capped)
  const confidence = Math.round(clamp(25 + Math.abs(z) * 25, 0, 99));
  if (z >= 2)
    return { contractType: "PUT", confidence, reason: `Acima da banda superior (z=${z.toFixed(2)})`, duration };
  if (z <= -2)
    return { contractType: "CALL", confidence, reason: `Abaixo da banda inferior (z=${z.toFixed(2)})`, duration };
  return { contractType: null, confidence, reason: `Dentro das bandas (z=${z.toFixed(2)})`, duration };
}

export function evenOdd(points: PricePoint[]): Signal {
  if (points.length < 10) return none("A recolher ticks…", 1);
  const digits = points.map((p) => lastDigit(p.quote, p.pipSize));
  const even = digits.filter((d) => d % 2 === 0).length;
  const evenShare = (even / digits.length) * 100;
  const dominantEven = evenShare >= 50;
  const confidence = Math.round(clamp(dominantEven ? evenShare : 100 - evenShare, 0, 99));
  return {
    contractType: dominantEven ? "DIGITEVEN" : "DIGITODD",
    confidence,
    reason: `${dominantEven ? "Pares" : "Ímpares"} em ${confidence}% dos últimos ${digits.length} dígitos`,
    duration: 1,
  };
}

export function momentum(prices: number[], duration = 5): Signal {
  if (prices.length < 5) return none("A recolher ticks…", duration);
  let streak = 0;
  let dir = 0;
  for (let i = prices.length - 1; i > 0; i--) {
    const d = Math.sign(prices[i]! - prices[i - 1]!);
    if (d === 0) break;
    if (dir === 0) dir = d;
    if (d !== dir) break;
    streak++;
  }
  let ups = 0;
  let moves = 0;
  for (let i = 1; i < prices.length; i++) {
    const d = Math.sign(prices[i]! - prices[i - 1]!);
    if (d !== 0) moves++;
    if (d > 0) ups++;
  }
  const upShare = moves ? ups / moves : 0.5;
  const agreement = dir > 0 ? upShare : 1 - upShare;
  const confidence = Math.round(clamp(agreement * 60 + (Math.min(streak, 8) / 8) * 40, 0, 99));
  if (streak < 3 || dir === 0) {
    return { contractType: null, confidence, reason: `Sequência de ${streak} tick(s) — insuficiente`, duration };
  }
  return {
    contractType: dir > 0 ? "CALL" : "PUT",
    confidence,
    reason: `${streak} ticks seguidos a ${dir > 0 ? "subir" : "descer"}`,
    duration,
  };
}

function avgAbsMove(prices: number[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 1; i < prices.length; i++) {
    sum += Math.abs(prices[i]! - prices[i - 1]!);
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Acumulador: entra só quando o preço está parado numa faixa estreita e a
 * volatilidade recente está a acalmar — é quando o ACCU tem mais hipóteses
 * de sobreviver tick a tick sem romper a faixa. Se a faixa alargar ou a
 * volatilidade subir, não entra (o ACCU perde todo o stake no rompimento).
 */
export function accumulator(points: PricePoint[]): Signal {
  if (points.length < 20) return none("A recolher ticks…", 0);
  const prices = points.map((p) => p.quote);
  const recent = prices.slice(-20);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const range = Math.max(...recent) - Math.min(...recent);
  const relRange = mean !== 0 ? range / Math.abs(mean) : 1;
  const mRecent = avgAbsMove(prices.slice(-10));
  const mOlder = avgAbsMove(prices.slice(-30, -10));
  const calming = mOlder > 0 ? mRecent / mOlder : 1;
  // Faixa estreita (< 0,15% em 20 ticks) e volatilidade a acalmar (< 80% da anterior).
  const tight = relRange < 0.0015 && calming < 0.8;
  const confidence = Math.round(
    clamp(55 + (1 - Math.min(relRange / 0.0015, 1)) * 25 + (1 - Math.min(calming, 1)) * 20, 0, 99),
  );
  if (!tight) {
    return {
      contractType: null,
      confidence,
      reason: `Faixa larga (${(relRange * 100).toFixed(2)}% em 20 ticks) — sem entrada de Acumulador`,
      duration: 0,
    };
  }
  return {
    contractType: "ACCU",
    confidence,
    reason: `Faixa estreita (${(relRange * 100).toFixed(3)}% em 20 ticks) e volatilidade a acalmar`,
    duration: 0,
  };
}

/** Run the selected strategy on the last `window` ticks. */
export function analyze(
  strategy: StrategyId,
  points: PricePoint[],
  window: number,
  tickDuration = 5,
): Signal {
  const slice = points.slice(-window);
  const prices = slice.map((p) => p.quote);
  switch (strategy) {
    case "bollinger":
      return bollinger(prices, tickDuration);
    case "even_odd":
      return evenOdd(slice);
    case "momentum":
      return momentum(prices, tickDuration);
    case "accumulator":
      return accumulator(slice);
  }
}

/** Only trade when the filter's confidence meets the user's minimum. */
export function passesFilter(signal: Signal, minConfidence: number): boolean {
  return signal.contractType !== null && signal.confidence >= minConfidence;
}

export function contractLabel(type: ContractType | string): string {
  switch (type) {
    case "CALL":
      return "RISE";
    case "PUT":
      return "FALL";
    case "DIGITEVEN":
      return "DÍGITO PAR";
    case "DIGITODD":
      return "DÍGITO ÍMPAR";
    case "ACCU":
      return "ACUMULADOR";
    case "MULTUP":
      return "MULTIPLICADOR UP";
    case "MULTDOWN":
      return "MULTIPLICADOR DOWN";
    default:
      return type;
  }
}
