import { describe, expect, it } from "vitest";
import { candleSignal, closedCandles, type Candle } from "./candle-signal";

function trend(n: number, step: number, noise = 0.3): Candle[] {
  const out: Candle[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const wiggle = Math.sin(i * 1.7) * noise;
    const open = p;
    p = p + step + wiggle * Math.abs(step);
    out.push({ epoch: i * 60, open, close: p, high: Math.max(open, p) + Math.abs(step) * 0.3, low: Math.min(open, p) - Math.abs(step) * 0.3 });
  }
  return out;
}

describe("candleSignal (M1)", () => {
  it("espera enquanto não há velas suficientes", () => {
    const s = candleSignal(trend(20, 0.1));
    expect(s.direction).toBeNull();
    expect(s.wait).toMatch(/A ler o gráfico/);
  });
  it("nunca sugere entrada num mercado lateral (ADX fraco ou indicadores divididos)", () => {
    const flat: Candle[] = Array.from({ length: 120 }, (_, i) => {
      const c = 100 + Math.sin(i) * 0.05;
      return { epoch: i * 60, open: 100, close: c, high: 100.06, low: 99.94 };
    });
    expect(candleSignal(flat).direction).toBeNull();
  });
  it("só usa velas fechadas: ignora a vela em formação", () => {
    const c = trend(10, 0.1);
    expect(closedCandles(c, 9 * 60 + 30)).toHaveLength(9);
    expect(closedCandles(c, 10 * 60)).toHaveLength(10);
  });
  it("numa subida forte com recuo leve não sugere descer", () => {
    expect(candleSignal(trend(150, 0.2)).direction).not.toBe("PUT");
  });
  it("numa descida forte não sugere subir", () => {
    expect(candleSignal(trend(150, -0.2)).direction).not.toBe("CALL");
  });
});
