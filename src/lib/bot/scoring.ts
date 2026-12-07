/**
 * scoring.ts — Motor inteligente de entrada (pontuação) para o Multiplicador.
 *
 * Analisa simultaneamente: Bandas de Bollinger, EMA 9 e EMA 21, RSI 14, ATR,
 * momentum, inclinação das médias, força da tendência, volatilidade recente
 * e distância do preço em relação às bandas. NÃO entra só porque o preço
 * tocou uma banda.
 *
 * Reconciliação importante: os indicadores são calculados sobre o histórico
 * de preços (os ticks são o feed de dados dos índices de volatilidade) —
 * isto NÃO é a "contagem de ticks" que o utilizador rejeitou (frequência de
 * dígitos, z-score de 10 ticks como único sinal). A decisão de entrada no
 * Multiplicador é pontuação + Groq, nunca contagem de ticks.
 *
 * Pontuação 0–99 por componentes (cada um 0..máx, com detalhe):
 * - Tendência (EMA 9/21 + inclinação): 0–20
 * - Momentum (ROC 5 e 10): 0–20
 * - Bollinger (posição + z + rompimento/reversão): 0–20
 * - RSI 14: 0–15
 * - Volatilidade (normal): 0–10
 * - Duas janelas (curta + longa concordando): 0–15
 * Total 100. A pontuação só é comparada com o mínimo do modo escolhido
 * (Sniper 90–95, Conservador 80–85, Agressivo 70–75); a IA Groq faz a
 * segunda validação sobre estes dados estruturados.
 */

import { analyzeMarket, type MarketContext } from "./filters";
import type { PricePoint } from "./strategies";

export type ScoreClassification =
  | "dados insuficientes"
  | "volatilidade excessiva"
  | "mercado parado"
  | "indicadores conflitantes"
  | "sem direção"
  | "lateral"
  | "rompimento verdadeiro"
  | "rompimento falso"
  | "reversão com confirmação"
  | "tendência";

export interface ScoreComponent {
  label: string;
  /** Pontos obtidos (0..max). */
  points: number;
  max: number;
  detail: string;
}

export interface MarketScore {
  /** Direção com mais evidência: "up" (MULTUP), "down" (MULTDOWN) ou null. */
  direction: "up" | "down" | null;
  /** Pontuação total 0–99. */
  score: number;
  classification: ScoreClassification;
  breakdown: ScoreComponent[];
  /** Indicadores calculados (para a IA e para o painel). */
  indicators: {
    ema9: number;
    ema21: number;
    rsi14: number;
    atr14: number;
    bollingerZ: number;
    /** Posição do preço nas bandas: 0 = banda inferior, 1 = superior, >1 acima, <0 abaixo. */
    bollingerPosition: number;
    momentum5: number;
    momentum10: number;
  };
  reasons: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function ema(prices: number[], period: number): number {
  const k = 2 / (period + 1);
  let value = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < prices.length; i++) {
    value = prices[i]! * k + value * (1 - k);
  }
  return value;
}

function rsi(prices: number[], period = 14): number {
  if (prices.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const d = prices[i]! - prices[i - 1]!;
    if (d > 0) gains += d;
    else losses -= d;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** ATR aproximado com ticks (sem OHLC): média de |Δ| dos últimos 14 ticks. */
function atr(prices: number[], period = 14): number {
  const slice = prices.slice(-(period + 1));
  if (slice.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < slice.length; i++) sum += Math.abs(slice[i]! - slice[i - 1]!);
  return sum / (slice.length - 1);
}

function bollingerStats(prices: number[], period = 20): { mean: number; sd: number; z: number; position: number } {
  const slice = prices.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
  const last = prices[prices.length - 1]!;
  const z = sd === 0 ? 0 : (last - mean) / sd;
  const upper = mean + 2 * sd;
  const lower = mean - 2 * sd;
  const position = upper === lower ? 0.5 : (last - lower) / (upper - lower);
  return { mean, sd, z, position };
}

function roc(prices: number[], n: number): number {
  if (prices.length <= n) return 0;
  const now = prices[prices.length - 1]!;
  const then = prices[prices.length - 1 - n]!;
  return then === 0 ? 0 : ((now - then) / Math.abs(then)) * 100;
}

/** Pontuação do mercado. Precisa de ≥ 30 ticks; com menos, não há sinal. */
export function scoreMarket(points: PricePoint[]): MarketScore {
  const prices = points.map((p) => p.quote);
  const empty = (classification: ScoreClassification, reasons: string[]): MarketScore => ({
    direction: null,
    score: 0,
    classification,
    breakdown: [],
    indicators: {
      ema9: 0,
      ema21: 0,
      rsi14: 50,
      atr14: 0,
      bollingerZ: 0,
      bollingerPosition: 0.5,
      momentum5: 0,
      momentum10: 0,
    },
    reasons,
  });
  if (prices.length < 30) {
    return empty("dados insuficientes", [`A recolher dados — ${prices.length}/30 ticks`]);
  }

  const ctx: MarketContext = analyzeMarket(points);
  const last = prices[prices.length - 1]!;
  const ema9 = ema(prices, 9);
  const ema21 = ema(prices, 21);
  const slopePct = last !== 0 ? ((ema9 - ema21) / Math.abs(last)) * 100 : 0;
  const rsi14 = rsi(prices, 14);
  const atr14 = atr(prices, 14);
  const bb = bollingerStats(prices, 20);
  const momentum5 = roc(prices, 5);
  const momentum10 = roc(prices, 10);

  // --- Votos de direção (cada indicador vota +1 subida, -1 descida ou 0) ---
  // Zona extrema da banda ou do RSI só vota CONTRA a direção quando o
  // momentum já virou (rejeição no topo / fundo). Numa tendência forte o
  // preço vive colado à banda superior com RSI alto — isso é continuação
  // de tendência, não sinal de descida; votar contra anularia o sinal.
  const emaVote = ema9 > ema21 ? 1 : ema9 < ema21 ? -1 : 0;
  const momVote = momentum5 > 0 && momentum10 > 0 ? 1 : momentum5 < 0 && momentum10 < 0 ? -1 : 0;
  const bbVote =
    bb.position > 1
      ? momentum5 > 0
        ? 1
        : -1
      : bb.position < 0
        ? momentum5 < 0
          ? -1
          : 1
        : bb.position < 0.2
          ? momentum5 >= 0
            ? 1
            : 0
          : bb.position > 0.8
            ? momentum5 <= 0
              ? -1
              : 0
            : 0;
  const rsiVote =
    rsi14 < 35 ? (momentum5 >= 0 ? 1 : 0) : rsi14 > 65 ? (momentum5 <= 0 ? -1 : 0) : 0;
  const voteSum = emaVote + momVote + bbVote + rsiVote;
  const upVotes = [emaVote, momVote, bbVote, rsiVote].filter((v) => v > 0).length;
  const downVotes = [emaVote, momVote, bbVote, rsiVote].filter((v) => v < 0).length;
  const conflict = upVotes >= 2 && downVotes >= 2;
  const direction: "up" | "down" | null = conflict
    ? null
    : voteSum > 0
      ? "up"
      : voteSum < 0
        ? "down"
        : null;
  const dirSign = direction === "up" ? 1 : direction === "down" ? -1 : 0;

  // --- Componentes (0..máx, para a direção escolhida) ---
  const breakdown: ScoreComponent[] = [];
  // Tendência (0–20): inclinação EMA 9/21 alinhada com a direção.
  const trendAligned = dirSign !== 0 && Math.sign(slopePct) === dirSign;
  const trendPoints = dirSign === 0 ? 5 : trendAligned ? Math.round(20 * Math.min(1, Math.abs(slopePct) / 0.3)) : 0;
  breakdown.push({
    label: "Tendência (EMA 9/21)",
    points: trendPoints,
    max: 20,
    detail: `EMA 9 ${ema9.toFixed(2)} vs EMA 21 ${ema21.toFixed(2)} (inclinação ${slopePct.toFixed(2)}%)`,
  });
  // Momentum (0–20): ROC 5 e 10 na direção.
  const momAligned = dirSign !== 0 && Math.sign(momentum5) === dirSign && Math.sign(momentum10) === dirSign;
  const momMag = Math.min(Math.abs(momentum5), Math.abs(momentum10));
  const momPoints = dirSign === 0 ? 5 : momAligned ? Math.round(20 * Math.min(1, momMag / 0.2)) : 0;
  breakdown.push({
    label: "Momentum (ROC 5/10)",
    points: momPoints,
    max: 20,
    detail: `ROC 5 ${momentum5.toFixed(2)}% · ROC 10 ${momentum10.toFixed(2)}%`,
  });
  // Bollinger (0–20): reversão no extremo ou rompimento com momentum.
  let bbPoints = 5;
  let bbDetail = `z=${bb.z.toFixed(2)} · posição ${(bb.position * 100).toFixed(0)}% nas bandas`;
  if (dirSign !== 0) {
    const isReversal =
      (direction === "up" && bb.position < 0.2 && bb.z < -1.5) ||
      (direction === "down" && bb.position > 0.8 && bb.z > 1.5);
    const isBreakout =
      (direction === "up" && bb.position > 1 && momentum5 > 0) ||
      (direction === "down" && bb.position < 0 && momentum5 < 0);
    const isFalseBreakout =
      (direction === "up" && bb.position > 1 && momentum5 <= 0) ||
      (direction === "down" && bb.position < 0 && momentum5 >= 0);
    if (isBreakout) {
      bbPoints = 20;
      bbDetail += " · rompimento com momentum";
    } else if (isReversal) {
      bbPoints = Math.round(15 + 5 * Math.min(1, (Math.abs(bb.z) - 1.5) / 1.5));
      bbDetail += " · reversão no extremo da banda";
    } else if (isFalseBreakout) {
      bbPoints = 0;
      bbDetail += " · rompimento falso (sem momentum)";
    } else if (
      (direction === "up" && bb.position > 0.8) ||
      (direction === "down" && bb.position < 0.2)
    ) {
      bbPoints = 0;
      bbDetail += " · preço no extremo oposto à direção";
    }
  }
  breakdown.push({ label: "Bollinger", points: bbPoints, max: 20, detail: bbDetail });
  // RSI (0–15): zona favorável à direção; extremo contra a direção vale 0.
  let rsiPoints = 10;
  let rsiDetail = `RSI 14 = ${rsi14.toFixed(0)}`;
  if (dirSign !== 0) {
    if (direction === "up") {
      if (rsi14 >= 45 && rsi14 <= 65) {
        rsiPoints = 15;
        rsiDetail += " · zona favorável à subida";
      } else if (rsi14 < 35) {
        rsiPoints = 12;
        rsiDetail += " · sobrevendido (reversão para cima)";
      } else if (rsi14 > 75) {
        rsiPoints = 0;
        rsiDetail += " · sobrecomprado — não perseguir a subida";
      }
    } else {
      if (rsi14 >= 35 && rsi14 <= 55) {
        rsiPoints = 15;
        rsiDetail += " · zona favorável à descida";
      } else if (rsi14 > 65) {
        rsiPoints = 12;
        rsiDetail += " · sobrecomprado (reversão para baixo)";
      } else if (rsi14 < 25) {
        rsiPoints = 0;
        rsiDetail += " · sobrevendido — não perseguir a descida";
      }
    }
  }
  breakdown.push({ label: "RSI 14", points: rsiPoints, max: 15, detail: rsiDetail });
  // Volatilidade (0–10): normal vale tudo; anormal vale 0 (e bloqueia).
  const volPoints = ctx.volatilityState === "normal" ? 10 : 0;
  breakdown.push({
    label: "Volatilidade (ATR)",
    points: volPoints,
    max: 10,
    detail: `ATR 14 = ${atr14.toFixed(4)} · ${ctx.volatilityState === "normal" ? "normal" : ctx.volatilityState === "high" ? "anormal (alta)" : "mercado parado"}`,
  });
  // Duas janelas (0–15): curta e longa concordando na direção.
  const winPoints =
    dirSign !== 0 && ctx.windowsAgree && ctx.agreedDirection === dirSign
      ? 15
      : ctx.windowsAgree
        ? 0
        : 5;
  breakdown.push({
    label: "Duas janelas",
    points: winPoints,
    max: 15,
    detail:
      dirSign !== 0 && ctx.windowsAgree && ctx.agreedDirection === dirSign
        ? "Curta e longa concordam na direção"
        : ctx.windowsAgree
          ? "Janelas concordam na direção oposta"
          : "Janelas sem consenso",
  });

  const score = Math.min(99, breakdown.reduce((a, b) => a + b.points, 0));

  // --- Classificação ---
  let classification: ScoreClassification;
  const reasons: string[] = [];
  if (ctx.volatilityState === "high") {
    classification = "volatilidade excessiva";
    reasons.push(`Volatilidade anormal (${ctx.volatilityRatio}x o normal) — sem entrada`);
  } else if (ctx.volatilityState === "dead") {
    classification = "mercado parado";
    reasons.push("Mercado parado — sem entrada");
  } else if (conflict) {
    classification = "indicadores conflitantes";
    reasons.push("Indicadores em conflito (tendência e momentum em lados opostos) — sem entrada");
  } else if (direction === null) {
    classification = "sem direção";
    reasons.push("Sem direção clara — sem entrada");
  } else if (trendPoints < 8 && !ctx.windowsAgree) {
    classification = "lateral";
    reasons.push("Mercado lateral — sem direção");
  } else if (bb.position > 1 || bb.position < 0) {
    const breakoutTrue = bbPoints === 20;
    classification = breakoutTrue ? "rompimento verdadeiro" : "rompimento falso";
    reasons.push(
      breakoutTrue
        ? `Rompimento da banda com momentum (${direction === "up" ? "subida" : "descida"})`
        : "Rompimento da banda sem momentum — falso",
    );
  } else if (
    (direction === "up" && bb.position < 0.2 && bb.z < -1.5) ||
    (direction === "down" && bb.position > 0.8 && bb.z > 1.5)
  ) {
    classification = "reversão com confirmação";
    reasons.push(`Reversão no extremo da banda (${direction === "up" ? "subida" : "descida"})`);
  } else {
    classification = "tendência";
    reasons.push(`Tendência ${direction === "up" ? "de subida" : "de descida"} com pontuação ${score}%`);
  }

  return {
    direction,
    score,
    classification,
    breakdown,
    indicators: {
      ema9: Math.round(ema9 * 100) / 100,
      ema21: Math.round(ema21 * 100) / 100,
      rsi14: Math.round(rsi14 * 10) / 10,
      atr14: Math.round(atr14 * 10000) / 10000,
      bollingerZ: Math.round(bb.z * 100) / 100,
      bollingerPosition: Math.round(bb.position * 100) / 100,
      momentum5: Math.round(momentum5 * 100) / 100,
      momentum10: Math.round(momentum10 * 100) / 100,
    },
    reasons,
  };
}
