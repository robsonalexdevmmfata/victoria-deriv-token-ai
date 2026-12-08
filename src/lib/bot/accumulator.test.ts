import { describe, expect, it } from "vitest";

import {
  ACCU_BARRIER_PCT_BY_SYMBOL,
  ACCU_MAX_TICKS_BY_GROWTH,
  accuEntryCalmCheck,
  accuTicksToTp,
  accumulatorBarrierSpec,
  accumulatorBarriers,
  accumulatorBarriersFromLive,
  accumulatorProgress,
  DEFAULT_ACCU_GROWTH_RATE,
  resolveAccumulatorBarriers,
  shouldExitAccuEarly,
  snapAccuGrowthRate,
} from "./accumulator";

/**
 * accumulator.test.ts — Tabela de barreiras reais do Acumulador por
 * símbolo e taxa (prints do DTrader oficial, 08/12/2026).
 *
 * Volatility 100 (1s) Index (1HZ100V), preço ~2.341:
 *   1% → ±0,04331% · 2% → ±0,04048% · 3% → ±0,03797% ·
 *   4% → ±0,03537% · 5% → ±0,03391%
 * Volatility 10 (1s) Index (1HZ10V):
 *   1% → ±0,00433% · 2% → ±0,00405% · 3% → ±0,00380% ·
 *   4% → ±0,00361% · 5% → ±0,00344%
 * Duração máxima (igual nos dois): 250 / 125 / 85 / 65 / 50 ticks.
 *
 * A faixa em pontos é SEMPRE barreira% × preço de entrada real — nunca
 * um valor fixo de outro símbolo.
 */

describe("tabela de barreiras reais por símbolo (DTrader, 08/12/2026)", () => {
  it("Volatility 100 (1s): barreira 1–5% e duração máxima", () => {
    const expected: Array<[number, number, number]> = [
      [0.01, 0.0004331, 250],
      [0.02, 0.0004048, 125],
      [0.03, 0.0003797, 85],
      [0.04, 0.0003537, 65],
      [0.05, 0.0003391, 50],
    ];
    for (const [growthRate, barrierPct, maxTicks] of expected) {
      const spec = accumulatorBarrierSpec("1HZ100V", growthRate);
      expect(spec).not.toBeNull();
      expect(spec!.barrierPct).toBeCloseTo(barrierPct, 7);
      expect(spec!.maxTicks).toBe(maxTicks);
      expect(spec!.growthRate).toBeCloseTo(growthRate, 9);
    }
    expect(ACCU_MAX_TICKS_BY_GROWTH).toEqual([250, 125, 85, 65, 50]);
  });

  it("Volatility 10 (1s): barreira ~10x mais estreita que no V100 (1s)", () => {
    const expected: Array<[number, number, number]> = [
      [0.01, 0.0000433, 250],
      [0.02, 0.0000405, 125],
      [0.03, 0.000038, 85],
      [0.04, 0.0000361, 65],
      [0.05, 0.0000344, 50],
    ];
    for (const [growthRate, barrierPct, maxTicks] of expected) {
      const spec = accumulatorBarrierSpec("1HZ10V", growthRate);
      expect(spec).not.toBeNull();
      expect(spec!.barrierPct).toBeCloseTo(barrierPct, 7);
      expect(spec!.maxTicks).toBe(maxTicks);
    }
    // A barreira do V10 (1s) é ~10x a do V100 (1s) em cada taxa.
    for (let i = 0; i < 5; i++) {
      const ratio =
        ACCU_BARRIER_PCT_BY_SYMBOL["1HZ100V"]![i]! / ACCU_BARRIER_PCT_BY_SYMBOL["1HZ10V"]![i]!;
      expect(ratio).toBeGreaterThan(9);
      expect(ratio).toBeLessThan(11);
    }
  });

  it("a barreira estreita com o crescimento maior (1% mais larga, 5% mais estreita)", () => {
    for (const symbol of ["1HZ100V", "1HZ10V"]) {
      const pcts = [0.01, 0.02, 0.03, 0.04, 0.05].map(
        (g) => accumulatorBarrierSpec(symbol, g)!.barrierPct,
      );
      for (let i = 1; i < pcts.length; i++) expect(pcts[i]!).toBeLessThan(pcts[i - 1]!);
    }
  });

  it("símbolos sem medição (R_100, R_75, …) não têm tabela — devolve null", () => {
    for (const symbol of ["R_100", "R_75", "R_50", "R_25", "R_10", "1HZ25V", "1HZ50V", "1HZ75V"]) {
      expect(accumulatorBarrierSpec(symbol, 0.03)).toBeNull();
      expect(accumulatorBarriers(1000, 0.03, symbol)).toBeNull();
    }
  });

  it("arredonda a taxa para a taxa suportada mais próxima (1–5%)", () => {
    expect(snapAccuGrowthRate(0.5)).toBe(0.05);
    expect(snapAccuGrowthRate(0)).toBe(0.01);
    expect(snapAccuGrowthRate(0.033)).toBe(0.03);
    expect(snapAccuGrowthRate(0.028)).toBe(0.03);
  });
});

describe("faixa em pontos a partir do preço de entrada real", () => {
  it("3% no Volatility 100 (1s) a 2.341 → ±0,889 pontos", () => {
    const b = accumulatorBarriers(2341, 0.03, "1HZ100V");
    expect(b).not.toBeNull();
    expect(b!.halfRange).toBeCloseTo(0.889, 3);
    expect(b!.low).toBeCloseTo(2341 - 0.889, 3);
    expect(b!.high).toBeCloseTo(2341 + 0.889, 3);
    expect(b!.barrierPct).toBeCloseTo(0.0003797, 7);
    expect(b!.maxTicks).toBe(85);
    expect(b!.source).toBe("measured");
  });

  it("1% no Volatility 100 (1s) a 2.341 → ±1,014 pontos", () => {
    const b = accumulatorBarriers(2341, 0.01, "1HZ100V");
    expect(b!.halfRange).toBeCloseTo(1.014, 3);
    expect(b!.maxTicks).toBe(250);
  });

  it("5% no Volatility 100 (1s) a 2.341 → ±0,794 pontos", () => {
    const b = accumulatorBarriers(2341, 0.05, "1HZ100V");
    expect(b!.halfRange).toBeCloseTo(0.794, 3);
    expect(b!.maxTicks).toBe(50);
  });

  it("3% no Volatility 10 (1s): a faixa em pontos depende do preço de entrada dele", () => {
    // Preço do V10 (1s) ~650: ±0,00380% → ±0,0247 pontos — nunca os ±0,889 do V100 (1s).
    const b = accumulatorBarriers(650, 0.03, "1HZ10V");
    expect(b!.halfRange).toBeCloseTo(0.0247, 4);
    expect(b!.halfRange).toBeLessThan(0.1);
  });

  it("o mesmo % dá faixas diferentes em preços de entrada diferentes", () => {
    const low = accumulatorBarriers(480, 0.03, "1HZ100V")!;
    const high = accumulatorBarriers(2341, 0.03, "1HZ100V")!;
    expect(low.halfRange).toBeCloseTo(0.182, 3);
    expect(high.halfRange).toBeCloseTo(0.889, 3);
    expect(low.barrierPct).toBe(high.barrierPct);
  });
});

describe("barreira ao vivo da Deriv (high/low_barrier) substitui a tabela", () => {
  it("usa high/low_barrier da proposal_open_contract com origem 'live'", () => {
    const b = accumulatorBarriersFromLive({
      entrySpot: 2341,
      symbol: "1HZ100V",
      lowBarrier: 2340.11,
      highBarrier: 2341.89,
      maxTicks: 85,
      growthRate: 0.03,
    });
    expect(b.source).toBe("live");
    expect(b.low).toBeCloseTo(2340.11, 9);
    expect(b.high).toBeCloseTo(2341.89, 9);
    expect(b.halfRange).toBeCloseTo(0.89, 2);
    expect(b.maxTicks).toBe(85);
  });

  it("resolveAccumulatorBarriers prefere o ao vivo à tabela", () => {
    const live = resolveAccumulatorBarriers({
      entrySpot: 2341,
      growthRate: 0.03,
      symbol: "1HZ100V",
      liveBarriers: { low: 2340.11, high: 2341.89 },
      liveMaxTicks: 85,
    });
    expect(live!.source).toBe("live");
    const table = resolveAccumulatorBarriers({
      entrySpot: 2341,
      growthRate: 0.03,
      symbol: "1HZ100V",
    });
    expect(table!.source).toBe("measured");
    expect(table!.halfRange).toBeCloseTo(0.889, 3);
  });

  it("símbolo sem tabela + barreiras ao vivo → usa o ao vivo", () => {
    const b = resolveAccumulatorBarriers({
      entrySpot: 480,
      growthRate: 0.03,
      symbol: "R_100",
      liveBarriers: { low: 479.8, high: 480.2 },
    });
    expect(b).not.toBeNull();
    expect(b!.source).toBe("live");
    expect(b!.halfRange).toBeCloseTo(0.2, 9);
  });

  it("símbolo sem tabela e sem ao vivo → null", () => {
    expect(
      resolveAccumulatorBarriers({ entrySpot: 480, growthRate: 0.03, symbol: "R_100" }),
    ).toBeNull();
  });
});

describe("progresso e saída antecipada com a barreira REAL", () => {
  const base = {
    entrySpot: 2341,
    stake: 1,
    growthRate: 0.03,
    symbol: "1HZ100V",
    takeProfit: 0.21,
    ticksElapsed: 5,
  };

  it("distância à barreira em % da meia-faixa REAL (±0,889 pts a 3%)", () => {
    // Preço a 2341,5: a 0,389 da barreira superior (2341,889) = 43,8% da meia-faixa.
    const p = accumulatorProgress({ ...base, currentQuote: 2341.5, pnl: 0.1 });
    expect(p.barrierKnown).toBe(true);
    expect(p.distanceToBarrierPct).toBeCloseTo((0.389 / 0.889) * 100, 0);
    expect(p.nearestBarrier).toBe("high");
    expect(p.atRisk).toBe(false);
    expect(p.breached).toBe(false);
  });

  it("atRisk quando o preço está a menos de 25% da meia-faixa REAL da barreira", () => {
    // Preço a 2341,8: a 0,089 da barreira superior = 10% da meia-faixa.
    const p = accumulatorProgress({ ...base, currentQuote: 2341.8, pnl: 0.15 });
    expect(p.atRisk).toBe(true);
    expect(p.distanceToBarrierPct).toBeLessThan(25);
  });

  it("breached quando o preço sai da faixa REAL (antes o modelo antigo dizia 'longe')", () => {
    // Preço a 2342,0: fora de 2341,889 — no modelo antigo (entrada ±3% = ±70 pts)
    // isto parecia estar a 97% da faixa, "seguro".
    const p = accumulatorProgress({ ...base, currentQuote: 2342.0, pnl: -1 });
    expect(p.breached).toBe(true);
    expect(p.distanceToBarrierPct).toBe(0);
  });

  it("sem barreira conhecida (R_100): progresso do TP continua, risco fica neutro", () => {
    const p = accumulatorProgress({
      ...base,
      symbol: "R_100",
      entrySpot: 480,
      currentQuote: 480.5,
      pnl: 0.1,
    });
    expect(p.barrierKnown).toBe(false);
    expect(p.barriers).toBeNull();
    expect(p.distanceToBarrierPct).toBeNull();
    expect(p.atRisk).toBe(false);
    expect(p.breached).toBe(false);
    expect(p.progressToTp).toBeCloseTo(0.1 / 0.21, 9);
  });

  it("shouldExitAccuEarly dispara com lucro parcial perto da barreira REAL", () => {
    expect(
      shouldExitAccuEarly({
        entrySpot: 2341,
        growthRate: 0.03,
        symbol: "1HZ100V",
        takeProfit: 0.21,
        currentQuote: 2341.8,
        pnl: 0.15,
      }),
    ).toBe(true);
  });

  it("shouldExitAccuEarly não dispara sem barreira conhecida (R_100 sem ao vivo)", () => {
    expect(
      shouldExitAccuEarly({
        entrySpot: 480,
        growthRate: 0.03,
        symbol: "R_100",
        takeProfit: 0.21,
        currentQuote: 480.1,
        pnl: 0.15,
      }),
    ).toBe(false);
  });

  it("shouldExitAccuEarly usa as barreiras ao vivo quando existem", () => {
    expect(
      shouldExitAccuEarly({
        entrySpot: 480,
        growthRate: 0.03,
        symbol: "R_100",
        takeProfit: 0.21,
        currentQuote: 480.16,
        pnl: 0.15,
        liveBarriers: { low: 479.8, high: 480.2 },
      }),
    ).toBe(true);
    expect(
      shouldExitAccuEarly({
        entrySpot: 480,
        growthRate: 0.03,
        symbol: "R_100",
        takeProfit: 0.21,
        currentQuote: 480.0,
        pnl: 0.15,
        liveBarriers: { low: 479.8, high: 480.2 },
      }),
    ).toBe(false);
  });
});

describe("padrão 1% e exposição até ao TP Stop", () => {
  it("o crescimento padrão é 1% (barreira mais larga, 250 ticks)", () => {
    expect(DEFAULT_ACCU_GROWTH_RATE).toBe(0.01);
    const spec = accumulatorBarrierSpec("1HZ100V", DEFAULT_ACCU_GROWTH_RATE);
    expect(spec!.barrierPct).toBeCloseTo(0.0004331, 7);
    expect(spec!.maxTicks).toBe(250);
    const spec10 = accumulatorBarrierSpec("1HZ10V", DEFAULT_ACCU_GROWTH_RATE);
    expect(spec10!.barrierPct).toBeCloseTo(0.0000433, 7);
    expect(spec10!.maxTicks).toBe(250);
  });

  it("ticks até ao TP Stop US$ 0,21 (stake US$ 1): ~20 a 1%, ~7 a 3%, ~4 a 5%", () => {
    expect(accuTicksToTp({ growthRate: 0.01, stake: 1, takeProfit: 0.21 })).toBe(20);
    expect(accuTicksToTp({ growthRate: 0.03, stake: 1, takeProfit: 0.21 })).toBe(7);
    expect(accuTicksToTp({ growthRate: 0.05, stake: 1, takeProfit: 0.21 })).toBe(4);
    expect(accuTicksToTp({ growthRate: 0.01, stake: 1, takeProfit: 1 })).toBe(70);
  });
});

describe("entrada conservadora — só com ticks bem calmos", () => {
  // Volatility 100 (1s) a 2341, barreira a 1% = ±0,04331% (±1,014 pts).
  const calmPrices = (() => {
    // 30 ticks: primeiros 10 com passos de 0,6; últimos 20 com passos de 0,15.
    const out: number[] = [2341];
    for (let i = 1; i < 10; i++) out.push(out[i - 1]! + (i % 2 === 0 ? 0.6 : -0.6));
    for (let i = 10; i < 30; i++) out.push(out[i - 1]! + 0.15);
    return out;
  })();
  const agitatedPrices = (() => {
    const out: number[] = [2341];
    for (let i = 1; i < 30; i++) out.push(out[i - 1]! + (i % 2 === 0 ? 0.6 : -0.6));
    return out;
  })();

  it("ticks calmos a 1% passam (movimento médio ~15% da barreira)", () => {
    const c = accuEntryCalmCheck({
      prices: calmPrices,
      symbol: "1HZ100V",
      growthRate: 0.01,
      stake: 1,
      takeProfit: 0.21,
    });
    expect(c.known).toBe(true);
    expect(c.calm).toBe(true);
    expect(c.ticksToTp).toBe(20);
    expect(c.tickStress).toBeLessThan(0.25);
  });

  it("ticks agitados a 1% bloqueiam (movimento médio ~59% da barreira)", () => {
    const c = accuEntryCalmCheck({
      prices: agitatedPrices,
      symbol: "1HZ100V",
      growthRate: 0.01,
      stake: 1,
      takeProfit: 0.21,
    });
    expect(c.known).toBe(true);
    expect(c.calm).toBe(false);
    expect(c.tickStress).toBeGreaterThan(0.25);
    expect(c.reason).toContain("agitados");
  });

  it("a 1% o limite é mais exigente que a 3% (exposição ~20 vs ~7 ticks)", () => {
    const args = { prices: calmPrices, symbol: "1HZ100V", stake: 1, takeProfit: 0.21 };
    const at1 = accuEntryCalmCheck({ ...args, growthRate: 0.01 });
    const at3 = accuEntryCalmCheck({ ...args, growthRate: 0.03 });
    expect(at1.stressLimit).toBeLessThan(at3.stressLimit);
    expect(at1.stressLimit).toBe(0.25);
    expect(at3.stressLimit).toBe(0.3);
  });

  it("sem barreira medida (R_100) não se avalia — a entrada segue as regras antigas", () => {
    const c = accuEntryCalmCheck({
      prices: agitatedPrices,
      symbol: "R_100",
      growthRate: 0.01,
      stake: 1,
      takeProfit: 0.21,
    });
    expect(c.known).toBe(false);
    expect(c.calm).toBe(true);
  });
});

import { accuSellAllowed, isFreshTickForEntry } from "./accumulator";
import { describe as d2, it as i2, expect as e2 } from "vitest";
d2("accumulator user rules", () => {
  i2("never sells at zero or negative P/L", () => {
    e2(accuSellAllowed(-0.22)).toBe(false);
    e2(accuSellAllowed(0)).toBe(false);
    e2(accuSellAllowed(0.22)).toBe(true);
  });
  i2("enters only on a tick newer than the last close", () => {
    e2(isFreshTickForEntry(100, 100)).toBe(false);
    e2(isFreshTickForEntry(101, 100)).toBe(true);
    e2(isFreshTickForEntry(null, null)).toBe(false);
  });
});
