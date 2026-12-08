/**
 * indicators.ts — Indicadores técnicos puros (sem rede, sem estado).
 *
 * Usados na seção de mercados reais (não OTC): RSI 14, MACD (12/26/9),
 * Médias Móveis (SMA 20 e SMA 50) e Bandas de Bollinger (20, 2σ).
 * As mesmas fórmulas do motor de pontuação (`scoring.ts`) — EMA e RSI —
 * reescritas aqui como funções exportadas para os gráficos, sem duplicar
 * a lógica de decisão do bot (que continua em `strategies.ts` /
 * `scoring.ts` e só opera Volatility).
 */

export interface MacdResult {
  line: number;
  signal: number;
  histogram: number;
}

export interface BollingerResult {
  upper: number;
  middle: number;
  lower: number;
}

export interface IndicatorsResult {
  /** Último preço. */
  last: number | null;
  /** RSI 14 (0–100; null com menos de 15 preços). */
  rsi14: number | null;
  /** MACD (null com menos de 35 preços). */
  macd: MacdResult | null;
  /** SMA 20 (null com menos de 20 preços). */
  ma20: number | null;
  /** SMA 50 (null com menos de 50 preços). */
  ma50: number | null;
  /** Bandas de Bollinger 20/2σ (null com menos de 20 preços). */
  bollinger: BollingerResult | null;
}

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function emaSeries(values: number[], period: number): number[] {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out = [value];
  for (let i = period; i < values.length; i++) {
    value = values[i]! * k + value * (1 - k);
    out.push(value);
  }
  return out;
}

export function rsi(values: number[], period = 14): number | null {
  if (values.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const d = values[i]! - values[i - 1]!;
    if (d > 0) gains += d;
    else losses -= d;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function macd(values: number[]): MacdResult | null {
  const fast = emaSeries(values, 12);
  const slow = emaSeries(values, 26);
  if (fast.length === 0 || slow.length === 0) return null;
  // Alinha as duas séries pelo fim: a EMA 26 começa 14 preços depois.
  const offset = fast.length - slow.length;
  const lineSeries = slow.map((s, i) => fast[i + offset]! - s);
  const signalSeries = emaSeries(lineSeries, 9);
  if (signalSeries.length === 0) return null;
  const line = lineSeries[lineSeries.length - 1]!;
  const signal = signalSeries[signalSeries.length - 1]!;
  return { line, signal, histogram: line - signal };
}

export function bollinger(values: number[], period = 20, mult = 2): BollingerResult | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const sd = Math.sqrt(slice.reduce((a, b) => a + (b - middle) ** 2, 0) / period);
  return { upper: middle + mult * sd, middle, lower: middle - mult * sd };
}

/** Todos os indicadores para uma série de preços de fecho. */
export function computeIndicators(values: number[]): IndicatorsResult {
  return {
    last: values.length ? values[values.length - 1]! : null,
    rsi14: rsi(values, 14),
    macd: macd(values),
    ma20: sma(values, 20),
    ma50: sma(values, 50),
    bollinger: bollinger(values, 20, 2),
  };
}

/** Leitura do RSI em linguagem simples (para o painel). */
export function rsiLabel(value: number | null): string {
  if (value == null) return "sem dados";
  if (value >= 70) return "sobrecomprado";
  if (value <= 30) return "sobrevendido";
  return "neutro";
}
