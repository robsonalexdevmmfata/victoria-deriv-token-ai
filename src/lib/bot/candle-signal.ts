/**
 * candle-signal.ts — Leitura do gráfico de 1 minuto (M1) para os mercados
 * não OTC (Forex e cripto). Funções puras, sem rede.
 *
 * Indicadores (os mais usados no mercado): EMA 9/21 (cruzamento), EMA 50
 * (tendência), MACD 12/26/9, RSI 14, Estocástico 14/3, ADX 14 (força da
 * tendência), Bandas de Bollinger 20/2 e ATR 14 (volatilidade).
 *
 * Decisão por confluência: só sugere entrada quando a maioria dos
 * indicadores concorda, a tendência tem força (ADX) e o mercado não está
 * parado (ATR). Usa SÓ velas fechadas — a vela em formação é ignorada,
 * para a entrada acontecer no início de uma vela nova.
 */

import { bollinger, emaSeries, macd, rsi } from "./indicators";

export interface Candle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CandleIndicators {
  ema9: number;
  ema21: number;
  ema50: number;
  rsi14: number;
  macdHist: number;
  macdHistPrev: number;
  stochK: number;
  stochD: number;
  adx: number;
  atr: number;
  atrAvg: number;
  bbUpper: number;
  bbLower: number;
  close: number;
}

export interface CandleSignal {
  direction: "CALL" | "PUT" | null;
  /** 0–100: percentagem de indicadores a favor da direção. */
  confidence: number;
  votesUp: number;
  votesDown: number;
  totalVotes: number;
  reasons: string[];
  /** Motivo de espera (quando direction = null). */
  wait: string | null;
  indicators: CandleIndicators | null;
  /** Época da última vela fechada usada na decisão. */
  candleEpoch: number | null;
}

export const MIN_CANDLES = 60;
export const MIN_ADX = 20;
export const MIN_VOTES = 5;

/** Remove a vela em formação (a última, se ainda não fechou). */
export function closedCandles(candles: Candle[], nowSec: number, granularity = 60): Candle[] {
  const last = candles[candles.length - 1];
  if (last && last.epoch + granularity > nowSec) return candles.slice(0, -1);
  return candles;
}

export function stochastic(c: Candle[], period = 14, smooth = 3): { k: number; d: number } | null {
  if (c.length < period + smooth) return null;
  const ks: number[] = [];
  for (let end = c.length - smooth; end < c.length; end++) {
    const win = c.slice(end - period + 1, end + 1);
    const hi = Math.max(...win.map((x) => x.high));
    const lo = Math.min(...win.map((x) => x.low));
    ks.push(hi === lo ? 50 : ((c[end]!.close - lo) / (hi - lo)) * 100);
  }
  const k = ks[ks.length - 1]!;
  const d = ks.reduce((a, b) => a + b, 0) / ks.length;
  return { k, d };
}

function trueRanges(c: Candle[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < c.length; i++) {
    const p = c[i - 1]!.close;
    out.push(Math.max(c[i]!.high - c[i]!.low, Math.abs(c[i]!.high - p), Math.abs(c[i]!.low - p)));
  }
  return out;
}

/** ATR (média de Wilder) — devolve a série. */
export function atrSeries(c: Candle[], period = 14): number[] {
  const tr = trueRanges(c);
  if (tr.length < period) return [];
  let v = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out = [v];
  for (let i = period; i < tr.length; i++) {
    v = (v * (period - 1) + tr[i]!) / period;
    out.push(v);
  }
  return out;
}

/** ADX de Wilder (força da tendência, 0–100). */
export function adx(c: Candle[], period = 14): number | null {
  if (c.length < period * 2 + 1) return null;
  const tr = trueRanges(c);
  const plus: number[] = [];
  const minus: number[] = [];
  for (let i = 1; i < c.length; i++) {
    const up = c[i]!.high - c[i - 1]!.high;
    const down = c[i - 1]!.low - c[i]!.low;
    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);
  }
  let trS = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let pS = plus.slice(0, period).reduce((a, b) => a + b, 0);
  let mS = minus.slice(0, period).reduce((a, b) => a + b, 0);
  const dx: number[] = [];
  for (let i = period; i <= tr.length; i++) {
    if (i > period) {
      trS = trS - trS / period + tr[i - 1]!;
      pS = pS - pS / period + plus[i - 1]!;
      mS = mS - mS / period + minus[i - 1]!;
    }
    const pdi = trS ? (pS / trS) * 100 : 0;
    const mdi = trS ? (mS / trS) * 100 : 0;
    dx.push(pdi + mdi ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0);
  }
  if (dx.length < period) return null;
  let a = dx.slice(0, period).reduce((x, y) => x + y, 0) / period;
  for (let i = period; i < dx.length; i++) a = (a * (period - 1) + dx[i]!) / period;
  return a;
}

export function computeCandleIndicators(c: Candle[]): CandleIndicators | null {
  if (c.length < MIN_CANDLES) return null;
  const closes = c.map((x) => x.close);
  const e9 = emaSeries(closes, 9);
  const e21 = emaSeries(closes, 21);
  const e50 = emaSeries(closes, 50);
  const r = rsi(closes, 14);
  const m = macd(closes);
  const mPrev = macd(closes.slice(0, -1));
  const st = stochastic(c);
  const ax = adx(c);
  const atrs = atrSeries(c);
  const bb = bollinger(closes, 20, 2);
  if (!e9.length || !e21.length || !e50.length || r == null || !m || !mPrev || !st || ax == null || !atrs.length || !bb)
    return null;
  const recentAtr = atrs.slice(-50);
  return {
    ema9: e9[e9.length - 1]!,
    ema21: e21[e21.length - 1]!,
    ema50: e50[e50.length - 1]!,
    rsi14: r,
    macdHist: m.histogram,
    macdHistPrev: mPrev.histogram,
    stochK: st.k,
    stochD: st.d,
    adx: ax,
    atr: atrs[atrs.length - 1]!,
    atrAvg: recentAtr.reduce((a, b) => a + b, 0) / recentAtr.length,
    bbUpper: bb.upper,
    bbLower: bb.lower,
    close: closes[closes.length - 1]!,
  };
}

/** Decisão por confluência sobre velas FECHADAS. */
export function candleSignal(closed: Candle[]): CandleSignal {
  const empty = (wait: string, ind: CandleIndicators | null = null): CandleSignal => ({
    direction: null,
    confidence: 0,
    votesUp: 0,
    votesDown: 0,
    totalVotes: 6,
    reasons: [],
    wait,
    indicators: ind,
    candleEpoch: closed[closed.length - 1]?.epoch ?? null,
  });
  const ind = computeCandleIndicators(closed);
  if (!ind) return empty(`A ler o gráfico (${closed.length}/${MIN_CANDLES} velas de 1 min)`);

  const up: string[] = [];
  const down: string[] = [];
  // 1. Cruzamento EMA 9/21
  (ind.ema9 > ind.ema21 ? up : down).push("EMA 9 " + (ind.ema9 > ind.ema21 ? "acima" : "abaixo") + " da EMA 21");
  // 2. Tendência: preço vs EMA 50
  (ind.close > ind.ema50 ? up : down).push("preço " + (ind.close > ind.ema50 ? "acima" : "abaixo") + " da EMA 50");
  // 3. MACD: histograma do lado certo e a crescer nesse sentido
  if (ind.macdHist > 0 && ind.macdHist >= ind.macdHistPrev) up.push("MACD positivo e a subir");
  else if (ind.macdHist < 0 && ind.macdHist <= ind.macdHistPrev) down.push("MACD negativo e a descer");
  // 4. RSI: momento sem extremo
  if (ind.rsi14 > 50 && ind.rsi14 < 70) up.push(`RSI ${ind.rsi14.toFixed(0)} (força compradora)`);
  else if (ind.rsi14 < 50 && ind.rsi14 > 30) down.push(`RSI ${ind.rsi14.toFixed(0)} (força vendedora)`);
  // 5. Estocástico: %K vs %D fora da zona extrema contrária
  if (ind.stochK > ind.stochD && ind.stochK < 80) up.push("Estocástico a cruzar para cima");
  else if (ind.stochK < ind.stochD && ind.stochK > 20) down.push("Estocástico a cruzar para baixo");
  // 6. Bollinger: preço dentro das bandas, do lado da média
  const mid = (ind.bbUpper + ind.bbLower) / 2;
  if (ind.close > mid && ind.close < ind.bbUpper) up.push("preço na metade superior de Bollinger");
  else if (ind.close < mid && ind.close > ind.bbLower) down.push("preço na metade inferior de Bollinger");

  const base = {
    votesUp: up.length,
    votesDown: down.length,
    totalVotes: 6,
    indicators: ind,
    candleEpoch: closed[closed.length - 1]!.epoch,
  };
  if (ind.adx < MIN_ADX)
    return { ...base, direction: null, confidence: 0, reasons: [], wait: `Tendência fraca (ADX ${ind.adx.toFixed(0)} < ${MIN_ADX})` };
  if (ind.atr < ind.atrAvg * 0.5)
    return { ...base, direction: null, confidence: 0, reasons: [], wait: "Mercado parado (ATR muito baixo)" };
  if (up.length >= MIN_VOTES && up.length > down.length)
    return { ...base, direction: "CALL", confidence: Math.round((up.length / 6) * 100), reasons: up, wait: null };
  if (down.length >= MIN_VOTES && down.length > up.length)
    return { ...base, direction: "PUT", confidence: Math.round((down.length / 6) * 100), reasons: down, wait: null };
  return {
    ...base,
    direction: null,
    confidence: 0,
    reasons: [],
    wait: `Indicadores divididos (${up.length} sobe / ${down.length} desce — precisa ${MIN_VOTES} de 6)`,
  };
}
