/**
 * filters.ts — Filtros determinísticos de mercado (regime + volatilidade).
 *
 * Estes filtros NÃO decidem a direção da entrada — são travas de segurança:
 * impedem o bot de operar quando o contexto está contra a estratégia ou
 * quando o mercado está anormal. A direção continua a ser da estratégia
 * (Rise/Fall, Dígito, Acumulador) ou da IA (Multiplicador).
 *
 * - Filtro de regime: não faz reversão (Bollinger) em tendência forte, nem
 *   momentum em mercado lateral.
 * - Filtro de volatilidade: não entra com volatilidade anormal (alta demais
 *   ou mercado parado/sem movimento).
 * - Confirmação em duas janelas: a janela curta e a longa têm de concordar
 *   na direção (usada por Bollinger e Momentum em strategies.ts).
 *
 * Tudo aqui é puro e determinístico — testável sem rede nem IA.
 */

import type { PricePoint } from "./strategies";

export type Regime = "trend_up" | "trend_down" | "sideways";
export type VolatilityState = "normal" | "high" | "dead";

export interface MarketContext {
  regime: Regime;
  /** Força da tendência em unidades de movimento médio (≥ 3 = tendência). */
  trendStrength: number;
  volatilityState: VolatilityState;
  /** Movimento médio recente (30 ticks) / base (200 ticks). */
  volatilityRatio: number;
  /** % de ticks a subir na janela curta (10) e na longa (30). */
  shortUpShare: number;
  longUpShare: number;
  /** As duas janelas concordam na direção? */
  windowsAgree: boolean;
  /** Direção consensual: 1 subida, -1 descida, 0 sem consenso. */
  agreedDirection: 1 | -1 | 0;
  /** Há dados suficientes (≥ 30 ticks) para avaliar o contexto? */
  enoughData: boolean;
}

const sma = (prices: number[], n: number): number => {
  const slice = prices.slice(-n);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
};

const avgAbsMove = (prices: number[]): number => {
  let sum = 0;
  let n = 0;
  for (let i = 1; i < prices.length; i++) {
    sum += Math.abs(prices[i]! - prices[i - 1]!);
    n++;
  }
  return n ? sum / n : 0;
};

const upShare = (prices: number[], n: number): number => {
  const slice = prices.slice(-n);
  let ups = 0;
  let moves = 0;
  for (let i = 1; i < slice.length; i++) {
    const d = Math.sign(slice[i]! - slice[i - 1]!);
    if (d !== 0) moves++;
    if (d > 0) ups++;
  }
  return moves ? ups / moves : 0.5;
};

/**
 * Contexto de mercado a partir dos ticks recentes. Precisa de ≥ 30 ticks;
 * com menos, `enoughData` é false e o bot não opera (aguarda dados).
 */
export function analyzeMarket(points: PricePoint[]): MarketContext {
  const prices = points.map((p) => p.quote);
  const noData: MarketContext = {
    regime: "sideways",
    trendStrength: 0,
    volatilityState: "dead",
    volatilityRatio: 0,
    shortUpShare: 0.5,
    longUpShare: 0.5,
    windowsAgree: false,
    agreedDirection: 0,
    enoughData: false,
  };
  if (prices.length < 30) return noData;

  const recentMove = avgAbsMove(prices.slice(-30));
  const baseMove = avgAbsMove(prices.slice(-200));
  const volatilityRatio = baseMove > 0 ? recentMove / baseMove : recentMove > 0 ? Infinity : 0;
  const volatilityState: VolatilityState =
    recentMove === 0 ? "dead" : volatilityRatio >= 2.5 ? "high" : volatilityRatio <= 0.25 ? "dead" : "normal";

  const short = sma(prices, 10);
  const long = sma(prices, 30);
  const diff = short - long;
  const trendStrength = recentMove > 0 ? Math.abs(diff) / recentMove : 0;
  const regime: Regime = trendStrength >= 3 ? (diff > 0 ? "trend_up" : "trend_down") : "sideways";

  const shortUpShare = upShare(prices, 10);
  const longUpShare = upShare(prices, 30);
  const upAgree = shortUpShare >= 0.6 && longUpShare >= 0.55;
  const downAgree = shortUpShare <= 0.4 && longUpShare <= 0.45;
  return {
    regime,
    trendStrength: Math.round(trendStrength * 100) / 100,
    volatilityState,
    volatilityRatio: Math.round(volatilityRatio * 100) / 100,
    shortUpShare: Math.round(shortUpShare * 100) / 100,
    longUpShare: Math.round(longUpShare * 100) / 100,
    windowsAgree: upAgree || downAgree,
    agreedDirection: upAgree ? 1 : downAgree ? -1 : 0,
    enoughData: true,
  };
}

export interface GateResult {
  ok: boolean;
  reason: string;
}

/**
 * Reversão (Bollinger) só faz sentido sem tendência forte: apostar no
 * regresso à média durante uma tendência é lutar contra o mercado.
 */
export function regimeGate(strategy: "bollinger" | "momentum", ctx: MarketContext): GateResult {
  if (strategy === "bollinger") {
    if (ctx.regime !== "sideways" && ctx.trendStrength >= 5) {
      return {
        ok: false,
        reason: `Tendência forte ${ctx.regime === "trend_up" ? "de subida" : "de descida"} — sem reversão`,
      };
    }
    return { ok: true, reason: "Sem tendência forte — reversão permitida" };
  }
  if (ctx.regime === "sideways") {
    return { ok: false, reason: "Mercado lateral — sem momentum" };
  }
  return { ok: true, reason: `Tendência ${ctx.regime === "trend_up" ? "de subida" : "de descida"} — momentum permitido` };
}

/** Volatilidade anormal (alta demais ou mercado parado) bloqueia a entrada. */
export function volatilityGate(ctx: MarketContext): GateResult {
  if (ctx.volatilityState === "high") {
    return { ok: false, reason: `Volatilidade anormal (alta, ${ctx.volatilityRatio}x o normal) — sem entrada` };
  }
  if (ctx.volatilityState === "dead") {
    return { ok: false, reason: "Mercado parado — sem entrada" };
  }
  return { ok: true, reason: "Volatilidade normal" };
}
