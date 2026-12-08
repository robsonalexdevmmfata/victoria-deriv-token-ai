/**
 * market-temperature.ts — "Temperatura" do mercado por símbolo (mercados
 * reais, não OTC).
 *
 * Uma leitura rápida, em linguagem simples, do estado de um mercado a
 * partir dos ticks: quente (volatilidade a subir e/ou RSI em extremo),
 * morno (movimento normal) ou frio (volatilidade a acalmar e RSI neutro),
 * com o sentimento (compra/venda/neutro) dado pelo RSI e pelo momentum.
 *
 * As regras são RELATIVAS ao próprio símbolo (rácio de volatilidade
 * recente/anterior + RSI 0–100), por isso valem tanto para EUR/USD como
 * para BTC/USD — nunca se compara ATR absoluto entre símbolos.
 */

import { rsi } from "./indicators";

export type MarketTemperature = "Quente" | "Morno" | "Frio";
export type MarketSentiment = "compra" | "venda" | "neutro";

export interface MarketTemperatureResult {
  /** Quente / Morno / Frio. */
  temperature: MarketTemperature;
  /** Sentimento: compra / venda / neutro. */
  sentiment: MarketSentiment;
  /** RSI 14 (0–100). */
  rsi14: number;
  /** ATR 14 em % do preço. */
  atrPct: number;
  /** Volatilidade recente / anterior (> 1 a subir, < 1 a acalmar). */
  volRatio: number;
  /** Variação dos últimos 5 ticks, em %. */
  momentum5Pct: number;
  /** Frase curta para o terminal (pt-BR). */
  label: string;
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
 * Temperatura de um mercado a partir dos preços de fecho (ticks).
 * Precisa de ≥ 30 preços; com menos, devolve null (sem dados suficientes).
 *
 * - Quente: volatilidade recente ≥ 30% acima da anterior (volRatio > 1,3)
 *   OU RSI em extremo (≥ 70 sobrecomprado, ≤ 30 sobrevendido).
 * - Frio: volatilidade a acalmar (volRatio < 0,7) E RSI neutro (40–60).
 * - Morno: tudo o resto.
 * - Sentimento: compra com RSI > 55 e momentum positivo; venda com RSI <
 *   45 e momentum negativo; neutro no resto.
 */
export function marketTemperature(prices: number[]): MarketTemperatureResult | null {
  if (prices.length < 30) return null;
  const last = prices[prices.length - 1]!;
  const rsi14 = rsi(prices, 14) ?? 50;
  const atr = avgAbsMove(prices.slice(-15));
  const atrPct = last !== 0 ? (atr / Math.abs(last)) * 100 : 0;
  const recent = avgAbsMove(prices.slice(-10));
  const older = avgAbsMove(prices.slice(-30, -10));
  const volRatio = older > 0 ? recent / older : 1;
  const then = prices[prices.length - 6]!;
  const momentum5Pct = then !== 0 ? ((last - then) / Math.abs(then)) * 100 : 0;

  const hot = volRatio > 1.3 || rsi14 >= 70 || rsi14 <= 30;
  const cold = volRatio < 0.7 && rsi14 >= 40 && rsi14 <= 60;
  const temperature: MarketTemperature = hot ? "Quente" : cold ? "Frio" : "Morno";
  const sentiment: MarketSentiment =
    rsi14 > 55 && momentum5Pct >= 0 ? "compra" : rsi14 < 45 && momentum5Pct <= 0 ? "venda" : "neutro";

  const volText =
    volRatio > 1.3 ? "volatilidade a subir" : volRatio < 0.7 ? "volatilidade a acalmar" : "volatilidade estável";
  const label = `${temperature} — ${volText} · RSI ${rsi14.toFixed(0)} · sentimento ${sentiment}`;
  return { temperature, sentiment, rsi14, atrPct, volRatio, momentum5Pct, label };
}
