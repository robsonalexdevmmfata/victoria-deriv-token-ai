import type { ContractType } from "@/lib/deriv/types";
import { lastDigit } from "./digits";

export type StrategyId = "bollinger" | "even_odd" | "momentum";

export const STRATEGIES: { id: StrategyId; name: string; description: string }[] = [
  {
    id: "bollinger",
    name: "Reversão à Média (Rompimento de Bollinger)",
    description: "Quando o preço fecha fora das bandas (2σ), aposta no regresso à média. RISE/FALL · 5 ticks.",
  },
  {
    id: "even_odd",
    name: "Frequência de Dígitos Pares/Ímpares",
    description: "Segue o lado (par ou ímpar) dominante nos últimos dígitos. DÍGITO · 1 tick.",
  },
  {
    id: "momentum",
    name: "Tendência / Momentum (Ticks Consecutivos)",
    description: "Após 3+ ticks seguidos na mesma direção, segue a tendência. RISE/FALL · 5 ticks.",
  },
];

export interface Signal {
  contractType: ContractType | null;
  /** 0–99 score from the statistical filter. */
  confidence: number;
  reason: string;
  duration: number;
}

export interface PricePoint {
  quote: number;
  pipSize: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const none = (reason: string, duration = 5): Signal => ({ contractType: null, confidence: 0, reason, duration });

export function bollinger(prices: number[]): Signal {
  if (prices.length < 10) return none("A recolher ticks…");
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const variance = prices.reduce((a, b) => a + (b - mean) ** 2, 0) / prices.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return none("Mercado sem variação");
  const last = prices[prices.length - 1]!;
  const z = (last - mean) / sd;
  // z = 2 → 75%, z = 3 → 99% (capped)
  const confidence = Math.round(clamp(25 + Math.abs(z) * 25, 0, 99));
  if (z >= 2) return { contractType: "PUT", confidence, reason: `Acima da banda superior (z=${z.toFixed(2)})`, duration: 5 };
  if (z <= -2) return { contractType: "CALL", confidence, reason: `Abaixo da banda inferior (z=${z.toFixed(2)})`, duration: 5 };
  return { contractType: null, confidence, reason: `Dentro das bandas (z=${z.toFixed(2)})`, duration: 5 };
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

export function momentum(prices: number[]): Signal {
  if (prices.length < 5) return none("A recolher ticks…");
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
    return { contractType: null, confidence, reason: `Sequência de ${streak} tick(s) — insuficiente`, duration: 5 };
  }
  return {
    contractType: dir > 0 ? "CALL" : "PUT",
    confidence,
    reason: `${streak} ticks seguidos a ${dir > 0 ? "subir" : "descer"}`,
    duration: 5,
  };
}

/** Run the selected strategy on the last `window` ticks. */
export function analyze(strategy: StrategyId, points: PricePoint[], window: number): Signal {
  const slice = points.slice(-window);
  const prices = slice.map((p) => p.quote);
  switch (strategy) {
    case "bollinger":
      return bollinger(prices);
    case "even_odd":
      return evenOdd(slice);
    case "momentum":
      return momentum(prices);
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
    default:
      return type;
  }
}
