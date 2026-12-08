import { describe, expect, it } from "vitest";

import {
  buildProposalParams,
  clampMultiplier,
  clampTickDuration,
  DEFAULT_CONTRACT_CONFIG,
  DEFAULT_MULTIPLIER,
  mapSignalToContract,
  MIN_LIMIT_TAKE_PROFIT,
  MULTIPLIERS,
  multipliersForSymbol,
  shouldEarlySell,
} from "./contracts";
import { digitFrequency, lastDigit } from "./digits";
import { analyzeMarket, regimeGate, volatilityGate } from "./filters";
import {
  DEFAULT_GUARDIAN_CONFIG,
  guardianDecision,
  guardianFloor,
} from "./guardian";
import { loadJournal, summarizeJournal, type JournalEntry } from "./journal";
import {
  clampConfidenceForMode,
  DEFAULT_OPERATION_MODE,
  OPERATION_MODES,
} from "./modes";
import {
  canOpenNewTrade,
  canReopen,
  dailyStopReason,
  DEFAULT_RISK,
  isPaused,
  nextStake,
  pauseUntilMs,
  REOPEN_DELAY_MS,
  shouldPauseAfterLosses,
  stopReason,
  validateStart,
  withinSchedule,
  type RiskConfig,
} from "./risk";
import { scoreMarket } from "./scoring";
import {
  appendNotification,
  countUnread,
  loadNotifications,
  markAllRead,
  saveNotifications,
  type AppNotification,
} from "./notifications";
import { aiAllows, aiOfflineAllows } from "./ai";
import {
  accumulator,
  analyze,
  bollinger,
  momentum,
  passesFilter,
  STRATEGIES_BY_MODE,
} from "./strategies";
import {
  accumulatorBarrierSpec,
  accumulatorBarriers,
  accumulatorProgress,
  accumulatorTicksElapsed,
  analysisScopeForMode,
} from "./accumulator";
import { chartYDomain } from "./chart";

const risk: RiskConfig = {
  stake: 1,
  takeProfit: 10,
  stopLoss: 10,
  maxConsecutiveLosses: 3,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  maxStake: 10,
  dailyProfitGoal: 10,
  dailyLossLimit: 10,
  scheduleEnabled: false,
  scheduleStart: "09:00",
  scheduleEnd: "17:00",
};

// O token nunca sai do servidor: validateStart já não recebe token.
const ready = { appId: "123", connected: true, authenticated: true, risk };

describe("start safety checks", () => {
  it("blocks start without an App ID", () => {
    expect(validateStart({ ...ready, appId: "" })).toContain(
      "App ID não configurado no servidor (DERIV_APP_ID).",
    );
  });
  it("blocks start when the account is not connected", () => {
    expect(validateStart({ ...ready, authenticated: false })).toContain(
      "Ligue a conta antes de iniciar o bot.",
    );
  });
  it("blocks start with a stake below the $1 minimum", () => {
    expect(validateStart({ ...ready, risk: { ...risk, stake: 0.5 } })).toContain(
      "A entrada mínima é 1 USD.",
    );
  });
  it("blocks start without a Stop Loss", () => {
    expect(validateStart({ ...ready, risk: { ...risk, stopLoss: 0 } }).length).toBeGreaterThan(0);
  });
  it("blocks start without a Take Profit", () => {
    expect(validateStart({ ...ready, risk: { ...risk, takeProfit: NaN } }).length).toBeGreaterThan(0);
  });
  it("blocks start with an invalid schedule", () => {
    expect(
      validateStart({
        ...ready,
        risk: { ...risk, scheduleEnabled: true, scheduleStart: "9:00", scheduleEnd: "17:00" },
      }).length,
    ).toBeGreaterThan(0);
  });
  it("allows start when everything is set", () => {
    expect(validateStart(ready)).toEqual([]);
  });
});

describe("stake sizing", () => {
  it("keeps base stake when martingale is off", () => {
    expect(nextStake(risk, 1, true)).toBe(1);
  });
  it("multiplies the last stake after a loss when martingale is on", () => {
    expect(nextStake({ ...risk, martingaleEnabled: true }, 1.5, true)).toBe(3);
  });
  it("resets to base stake after a win", () => {
    expect(nextStake({ ...risk, martingaleEnabled: true }, 4, false)).toBe(1);
  });
  it("caps the martingale stake at the maximum stake", () => {
    expect(nextStake({ ...risk, martingaleEnabled: true, maxStake: 5 }, 4, true)).toBe(5);
  });
});

describe("auto stop", () => {
  it("stops at take profit", () => {
    expect(stopReason(risk, { totalPnl: 10, consecutiveLosses: 0 }, 1)).toBe("take_profit");
  });
  it("stops at stop loss", () => {
    expect(stopReason(risk, { totalPnl: -10, consecutiveLosses: 0 }, 1)).toBe("stop_loss");
  });
  it("does not stop the session on consecutive losses (it pauses with a cooldown instead)", () => {
    expect(stopReason(risk, { totalPnl: -3, consecutiveLosses: 3 }, 1)).toBe(null);
  });
  it("refuses a stake that could exceed the stop loss", () => {
    expect(stopReason(risk, { totalPnl: -8, consecutiveLosses: 1 }, 4)).toBe("stake_exceeds_stop_loss");
  });
});

describe("daily goal", () => {
  it("stops the day at the daily profit goal", () => {
    expect(dailyStopReason(risk, 10)).toBe("daily_profit_goal");
  });
  it("stops the day at the daily loss limit", () => {
    expect(dailyStopReason(risk, -10)).toBe("daily_loss_limit");
  });
  it("does not stop mid-day", () => {
    expect(dailyStopReason(risk, 5)).toBe(null);
  });
});

describe("schedule window", () => {
  it("is inside the window during the day", () => {
    expect(withinSchedule("09:00", "17:00", new Date(2026, 0, 1, 10, 0))).toBe(true);
  });
  it("is outside the window at night", () => {
    expect(withinSchedule("09:00", "17:00", new Date(2026, 0, 1, 18, 0))).toBe(false);
  });
  it("supports overnight windows", () => {
    expect(withinSchedule("22:00", "02:00", new Date(2026, 0, 1, 23, 30))).toBe(true);
    expect(withinSchedule("22:00", "02:00", new Date(2026, 0, 1, 1, 0))).toBe(true);
    expect(withinSchedule("22:00", "02:00", new Date(2026, 0, 1, 12, 0))).toBe(false);
  });
});

describe("contract proposals", () => {
  const base = { stake: 1, currency: "USD", symbol: "R_100", contract: DEFAULT_CONTRACT_CONFIG };

  it("rise/fall uses the configured tick duration (1–10)", () => {
    const p = buildProposalParams({ ...base, mode: "rise_fall", direction: "CALL" });
    expect(p).toMatchObject({
      proposal: 1,
      contract_type: "CALL",
      amount: 1,
      basis: "stake",
      duration: 5,
      duration_unit: "t",
    });
    expect(clampTickDuration(0)).toBe(1);
    expect(clampTickDuration(15)).toBe(10);
    expect(clampTickDuration(5)).toBe(5);
  });
  it("digit uses a 1-tick duration", () => {
    const p = buildProposalParams({ ...base, mode: "digit", direction: "DIGITEVEN" });
    expect(p).toMatchObject({ contract_type: "DIGITEVEN", duration: 1, duration_unit: "t" });
  });
  it("accumulator has growth rate, take profit and no duration", () => {
    const p = buildProposalParams({ ...base, mode: "accumulator", direction: "ACCU" });
    expect(p).toMatchObject({
      contract_type: "ACCU",
      // Padrão 1% desde 08/12/2026 (era 3%): barreira mais larga, 250 ticks.
      growth_rate: 0.01,
      limit_order: { take_profit: 0.21 },
    });
    expect(p).not.toHaveProperty("duration");
    // Margem Stop Loss padrão 0,001 < 0,01: não vai no limit_order nativo —
    // o fecho pela margem é feito pela venda antecipada do bot a cada tick.
    expect(DEFAULT_CONTRACT_CONFIG.accuStopLoss).toBe(0.001);
    expect(p["limit_order"]).not.toHaveProperty("stop_loss");
  });
  it("accumulator never sends stop_loss (holds until positive)", () => {
    const p = buildProposalParams({
      ...base,
      mode: "accumulator",
      direction: "ACCU",
      contract: { ...DEFAULT_CONTRACT_CONFIG, accuStopLoss: 0.05 },
    });
    expect(p["limit_order"]).toEqual({ take_profit: 0.21 });
    const small = buildProposalParams({
      ...base,
      mode: "accumulator",
      direction: "ACCU",
      contract: { ...DEFAULT_CONTRACT_CONFIG, accuStopLoss: 0.001 },
    });
    expect(small["limit_order"]).toMatchObject({ take_profit: 0.21 });
    expect(small["limit_order"]).not.toHaveProperty("stop_loss");
  });
  it("multiplier always opens MULTUP (up only), with limits", () => {
    const up = buildProposalParams({ ...base, mode: "multiplier", direction: "CALL" });
    // TP padrão 0,002 < MIN_LIMIT_TAKE_PROFIT (0,01): o limit_order nativo
    // fica só com o stop loss; o fecho por +0,002 é feito pela venda
    // antecipada do próprio bot (mecanismo principal para este alvo).
    expect(up).toMatchObject({
      contract_type: "MULTUP",
      multiplier: 400,
      duration_unit: "s",
      limit_order: { stop_loss: 0.5 },
    });
    expect(up["limit_order"]).not.toHaveProperty("take_profit");
    expect(up).not.toHaveProperty("duration");
    // Mesmo pedindo PUT, o Multiplicador só abre para cima (MULTUP).
    const down = buildProposalParams({ ...base, mode: "multiplier", direction: "PUT" });
    expect(down["contract_type"]).toBe("MULTUP");
    expect(mapSignalToContract("PUT", "multiplier")).toBe("MULTUP");
    expect(mapSignalToContract("CALL", "multiplier")).toBe("MULTUP");
    // Nos outros modos a direção continua a ser respeitada.
    expect(mapSignalToContract("PUT", "rise_fall")).toBe("PUT");
  });
  it("multiplier sends take_profit in limit_order only when >= 0,01", () => {
    expect(MIN_LIMIT_TAKE_PROFIT).toBe(0.01);
    const p = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.05 },
    });
    expect(p["limit_order"]).toMatchObject({ take_profit: 0.05, stop_loss: 0.5 });
    const small = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.002 },
    });
    expect(small["limit_order"]).not.toHaveProperty("take_profit");
  });
  it("multiplier includes the cancellation window when set", () => {
    const p = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, cancellation: "5m" },
    });
    expect(p["cancellation"]).toBe("5m");
  });
  it("multiplier list is per symbol (R_100 goes only to x400)", () => {
    // `multiplier_range` do MULTUP devolvido pelo contracts_for da Deriv.
    expect(multipliersForSymbol("R_100")).toEqual([40, 100, 200, 300, 400]);
    expect(multipliersForSymbol("1HZ100V")).toEqual([40, 100, 200, 300, 400]);
    expect(multipliersForSymbol("R_10")).toEqual([400, 1000, 2000, 3000, 4000]);
    expect(multipliersForSymbol("R_75")).toEqual([50, 100, 200, 300, 500]);
    expect(multipliersForSymbol("DESCONHECIDO")).toEqual([...MULTIPLIERS]);
    expect(DEFAULT_MULTIPLIER).toBe(400);
    expect(DEFAULT_CONTRACT_CONFIG.multiplier).toBe(400);
  });
  it("clampMultiplier never leaves the valid list", () => {
    const r100 = multipliersForSymbol("R_100");
    expect(clampMultiplier(500, r100)).toBe(400); // x500 não existe no R_100
    expect(clampMultiplier(1000, r100)).toBe(400);
    expect(clampMultiplier(250, r100)).toBe(200); // maior válido ≤ 250
    expect(clampMultiplier(50, r100)).toBe(40);
    expect(clampMultiplier(400, r100)).toBe(400);
    expect(clampMultiplier(Number.NaN, r100)).toBe(400);
    expect(clampMultiplier(100, multipliersForSymbol("R_10"))).toBe(400); // menor válido
  });
  it("multiplier proposal clamps an out-of-list value for the symbol", () => {
    // Uma configuração antiga com x500 (ou x1000) no R_100 chega à Deriv
    // já corrigida para x400 — a ordem nunca é rejeitada por isso.
    const p = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, multiplier: 500 },
    });
    expect(p["multiplier"]).toBe(400);
    const big = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, multiplier: 1000 },
    });
    expect(big["multiplier"]).toBe(400);
    const r75 = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      symbol: "R_75",
      contract: { ...DEFAULT_CONTRACT_CONFIG, multiplier: 1000 },
    });
    expect(r75["multiplier"]).toBe(500);
  });
});

describe("early sell (multiplier / accumulator)", () => {
  it("sells when profit reaches the take profit of 0,002", () => {
    expect(shouldEarlySell(0.002, 0.002, 0.5, true)).toBe(true);
    expect(shouldEarlySell(0.01, 0.002, 0.5, true)).toBe(true); // 1 tick favorável a x400 ≈ +0,01
  });
  it("holds just below the 0,002 target", () => {
    expect(shouldEarlySell(0.001, 0.002, 0.5, true)).toBe(false);
    expect(shouldEarlySell(0.0019, 0.002, 0.5, true)).toBe(false);
  });
  it("sells when loss reaches the stop loss", () => {
    expect(shouldEarlySell(-0.5, 0.002, 0.5, true)).toBe(true);
    expect(shouldEarlySell(-0.6, 0.002, 0.5, true)).toBe(true);
  });
  it("holds a small negative position (waits for recovery)", () => {
    expect(shouldEarlySell(-0.1, 0.002, 0.5, true)).toBe(false);
  });
  it("never sells when early sell is disabled", () => {
    expect(shouldEarlySell(0.25, 0.002, 0.5, false)).toBe(false);
  });
  it("never sells without targets", () => {
    expect(shouldEarlySell(0.25, null, null, true)).toBe(false);
  });
  it("accumulator closes on the margin stop loss of -0,001", () => {
    // Margem Stop Loss padrão do Acumulador (TP Stop 0,21).
    expect(shouldEarlySell(-0.001, 0.21, 0.001, true)).toBe(true);
    expect(shouldEarlySell(-0.002, 0.21, 0.001, true)).toBe(true);
  });
  it("accumulator holds a micro-loss below the margin stop loss", () => {
    expect(shouldEarlySell(-0.0005, 0.21, 0.001, true)).toBe(false);
    expect(shouldEarlySell(-0.0009, 0.21, 0.001, true)).toBe(false);
  });
  it("accumulator closes when profit reaches the TP Stop of 0,21", () => {
    expect(shouldEarlySell(0.21, 0.21, 0.001, true)).toBe(true);
    expect(shouldEarlySell(0.3, 0.21, 0.001, true)).toBe(true);
    expect(shouldEarlySell(0.209, 0.21, 0.001, true)).toBe(false);
  });
});

describe("confidence filter", () => {
  it("rejects signals below the minimum confidence", () => {
    expect(passesFilter({ contractType: "CALL", confidence: 74, reason: "", duration: 5 }, 75)).toBe(false);
  });
  it("accepts signals at the minimum confidence", () => {
    expect(passesFilter({ contractType: "CALL", confidence: 75, reason: "", duration: 5 }, 75)).toBe(true);
  });
});

describe("strategies", () => {
  it("bollinger signals FALL when price breaks above the upper band", () => {
    const prices = [...Array(19).fill(100), 110];
    expect(bollinger(prices).contractType).toBe("PUT");
  });
  it("momentum follows 3+ consecutive rising ticks", () => {
    expect(momentum([1, 2, 1, 2, 3, 4, 5]).contractType).toBe("CALL");
  });
  it("momentum uses the configured tick duration", () => {
    expect(momentum([1, 2, 1, 2, 3, 4, 5], 3).duration).toBe(3);
  });
  it("accumulator enters on a tight, calming range", () => {
    const quotes = [
      ...Array.from({ length: 15 }, (_, i) => (i % 2 === 0 ? 100 : 100.02)),
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.005)),
    ];
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    expect(accumulator(points).contractType).toBe("ACCU");
  });
  it("accumulator stays out when the range is wide", () => {
    const quotes = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? 100 : 110));
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    expect(accumulator(points).contractType).toBe(null);
  });

  it("accumulator enters on a 0.09% range — the normal R_100 band (confidence 85–90)", () => {
    // R_100 real: faixa de 20 ticks de 0,09%–0,28% é comportamento normal.
    // Primeiros 10 ticks com movimento maior (0,36) para a volatilidade
    // estar a acalmar; últimos 20 numa faixa de 0,09%.
    const quotes = [
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.36)),
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 100.09)),
    ];
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    const sig = accumulator(points);
    expect(sig.contractType).toBe("ACCU");
    expect(sig.confidence).toBeGreaterThanOrEqual(85);
    expect(sig.confidence).toBeLessThanOrEqual(90);
  });

  it("accumulator enters on a 0.20% range in Agressivo mode (confidence 70–75)", () => {
    const quotes = [
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.4)),
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 100.2)),
    ];
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    const sig = accumulator(points);
    expect(sig.contractType).toBe("ACCU");
    expect(sig.confidence).toBeGreaterThanOrEqual(70);
    expect(sig.confidence).toBeLessThanOrEqual(75);
    expect(passesFilter(sig, OPERATION_MODES.agressivo.min)).toBe(true);
  });

  it("accumulator on a 0.30% range scores 60–65 — below the Agressivo minimum", () => {
    const quotes = [
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.6)),
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 100.3)),
    ];
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    const sig = accumulator(points);
    expect(sig.contractType).toBe("ACCU");
    expect(sig.confidence).toBeGreaterThanOrEqual(60);
    expect(sig.confidence).toBeLessThanOrEqual(65);
    expect(passesFilter(sig, OPERATION_MODES.agressivo.min)).toBe(false);
  });

  it("accumulator stays out when the range exceeds the 0.40% safety ceiling", () => {
    const quotes = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? 100 : 100.45));
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    expect(accumulator(points).contractType).toBe(null);
  });

  it("accumulator stays out when volatility is rising sharply (calming > 1.3)", () => {
    // Faixa estreita (0,10%), mas o movimento recente é 5x o anterior.
    const quotes = [
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 100.02)),
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.1)),
    ];
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    expect(accumulator(points).contractType).toBe(null);
  });

  it("accumulator with a measured symbol enters only on calm ticks (1% on 1HZ100V)", () => {
    // Últimos 20 ticks com passos de 0,15 pts a 2341 (movimento médio ~15%
    // da barreira de 1%) — faixa estreita E ticks calmos.
    const quotes = (() => {
      const out: number[] = [2341];
      for (let i = 1; i < 10; i++) out.push(out[i - 1]! + (i % 2 === 0 ? 0.6 : -0.6));
      for (let i = 10; i < 30; i++) out.push(out[i - 1]! + 0.15);
      return out;
    })();
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    const sig = accumulator(points, { symbol: "1HZ100V", growthRate: 0.01, stake: 1, takeProfit: 0.21 });
    expect(sig.contractType).toBe("ACCU");
    expect(sig.reason).toContain("Ticks calmos");
  });

  it("accumulator with a measured symbol stays out on agitated ticks (1% on 1HZ100V)", () => {
    // Faixa estreita (0,6 pts), mas cada tick anda 0,6 pts — ~59% da
    // barreira de 1%. A 1% a ordem fica ~20 ticks exposta: sem entrada.
    const quotes = (() => {
      const out: number[] = [2341];
      for (let i = 1; i < 30; i++) out.push(out[i - 1]! + (i % 2 === 0 ? 0.6 : -0.6));
      return out;
    })();
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    const sig = accumulator(points, { symbol: "1HZ100V", growthRate: 0.01, stake: 1, takeProfit: 0.21 });
    expect(sig.contractType).toBe(null);
    expect(sig.reason).toContain("agitados");
  });

  it("accumulator without a measured symbol (R_100) keeps the old range-only rules", () => {
    const quotes = (() => {
      const out: number[] = [2341];
      for (let i = 1; i < 30; i++) out.push(out[i - 1]! + (i % 2 === 0 ? 0.6 : -0.6));
      return out;
    })();
    const points = quotes.map((quote) => ({ quote, pipSize: 2 }));
    // Sem barreira medida não há filtro de ticks calmos — a faixa estreita chega.
    expect(accumulator(points, { symbol: "R_100", growthRate: 0.01 }).contractType).toBe("ACCU");
    expect(accumulator(points).contractType).toBe("ACCU");
  });
});

describe("AI confirmation fallback when Groq is offline", () => {
  const signal = { contractType: "ACCU" as const, confidence: 73, reason: "Faixa estreita", duration: 0 };
  const failedVerdict = {
    decision: "SKIP" as const,
    confidence: 0,
    reason: "Chave da Groq não configurada",
    failed: true,
  };

  it("aiAllows never approves on a failed verdict", () => {
    expect(aiAllows(signal, failedVerdict, 70, "ACCU")).toBe(false);
  });

  it("aiOfflineAllows approves from the local signal when it passes the mode filter", () => {
    expect(aiOfflineAllows(signal, 70)).toBe(true);
  });

  it("aiOfflineAllows still blocks a local signal below the mode minimum", () => {
    expect(aiOfflineAllows({ ...signal, confidence: 64 }, 70)).toBe(false);
    expect(aiOfflineAllows({ ...signal, contractType: null }, 70)).toBe(false);
  });
});

describe("analysis window 1–10 ticks", () => {
  const points = Array.from({ length: 30 }, (_, i) => ({
    quote: 100 + Math.sin(i / 3) * 0.5,
    pipSize: 2,
  }));
  const strategies = ["bollinger", "momentum", "even_odd", "accumulator", "ai"] as const;

  it("never produces NaN or out-of-range confidence with window=1", () => {
    for (const s of strategies) {
      const sig = analyze(s, points, 1);
      expect(Number.isNaN(sig.confidence)).toBe(false);
      expect(sig.confidence).toBeGreaterThanOrEqual(0);
      expect(sig.confidence).toBeLessThanOrEqual(99);
    }
  });

  it("works for every window from 1 to 10", () => {
    for (let w = 1; w <= 10; w++) {
      for (const s of strategies) {
        const sig = analyze(s, points, w);
        expect(Number.isNaN(sig.confidence)).toBe(false);
        expect(sig.confidence).toBeGreaterThanOrEqual(0);
        expect(sig.confidence).toBeLessThanOrEqual(99);
      }
    }
  });

  it("handles a flat series without NaN", () => {
    const flat = Array.from({ length: 30 }, () => ({ quote: 100, pipSize: 2 }));
    for (let w = 1; w <= 10; w++) {
      const sig = analyze("bollinger", flat, w);
      expect(Number.isNaN(sig.confidence)).toBe(false);
      expect(sig.contractType).toBeNull();
    }
  });

  it("accumulator enters through analyze() with its fixed 30-tick lookback", () => {
    const quotes = [
      ...Array.from({ length: 15 }, (_, i) => (i % 2 === 0 ? 100 : 100.02)),
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100 : 100.005)),
    ];
    const pts = quotes.map((quote) => ({ quote, pipSize: 2 }));
    // Antes da correção, analyze() cortava para a janela 1–10 e o Acumulador
    // nunca entrava, porque precisa de 20+ pontos.
    expect(analyze("accumulator", pts, 5).contractType).toBe("ACCU");
    expect(analyze("accumulator", pts, 1).contractType).toBe("ACCU");
  });
});

describe("digits", () => {
  it("reads the last digit with pip size padding", () => {
    expect(lastDigit(575.3, 2)).toBe(0);
    expect(lastDigit(9476.69, 2)).toBe(9);
  });
  it("computes digit frequencies as percentages", () => {
    expect(digitFrequency([1, 1, 2, 3])[1]).toBe(50);
  });
});

describe("multiplier cycle: $1 → TP +0,002 → venda antecipada → reentrada → meta diária", () => {
  it("repeats $1 orders until the daily profit goal and then stops", () => {
    const cfg = { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.002, multStopLoss: 0.5 };
    const r: RiskConfig = { ...risk, stake: 1, dailyProfitGoal: 0.01, dailyLossLimit: 10, scheduleEnabled: false };
    let dailyPnl = 0;
    let lastStake: number | null = null;
    let lastWasLoss = false;
    let trades = 0;
    // Simula o ciclo do hook: cada ordem de $1 fecha com +$0,002 de lucro.
    // A precisão é de 4 casas — arredondar para 2 casas apagaria os 0,002.
    while (dailyStopReason(r, dailyPnl) === null && trades < 20) {
      const stake = nextStake(r, lastStake, lastWasLoss);
      expect(stake).toBe(1); // sempre $1 após lucro (Martingale só sobe após perda)
      const params = buildProposalParams({
        mode: "multiplier",
        direction: "CALL",
        stake,
        currency: "USD",
        symbol: "R_100",
        contract: cfg,
      });
      expect(params["contract_type"]).toBe("MULTUP");
      // Lucro atinge o TP → venda antecipada (o bot vende sem esperar o vencimento).
      expect(shouldEarlySell(0.002, cfg.multTakeProfit, cfg.multStopLoss, cfg.earlySell)).toBe(true);
      dailyPnl = Math.round((dailyPnl + 0.002) * 10000) / 10000;
      lastStake = stake;
      lastWasLoss = false;
      trades++;
    }
    expect(trades).toBe(5); // 5 × $0,002 = $0,01 = meta diária
    expect(dailyPnl).toBe(0.01);
    expect(dailyStopReason(r, dailyPnl)).toBe("daily_profit_goal");
  });

  it("respects the trading-hours window; with the switch off it runs 24h", () => {
    // O portão do maybeTrade: scheduleEnabled=false → nunca bloqueia (24h).
    const gateBlocks = (enabled: boolean, start: string, end: string, now: Date) =>
      enabled && !withinSchedule(start, end, now);
    // Janela 09:00–17:00: 10h dentro, 18h fora.
    expect(gateBlocks(true, "09:00", "17:00", new Date(2026, 0, 1, 10, 0))).toBe(false);
    expect(gateBlocks(true, "09:00", "17:00", new Date(2026, 0, 1, 18, 0))).toBe(true);
    // Interruptor desligado: opera 24h, inclusive de madrugada.
    expect(gateBlocks(false, "09:00", "17:00", new Date(2026, 0, 1, 3, 0))).toBe(false);
    expect(gateBlocks(false, "09:00", "17:00", new Date(2026, 0, 1, 23, 30))).toBe(false);
    // Janela noturna (22:00–02:00) também funciona quando ligada.
    expect(gateBlocks(true, "22:00", "02:00", new Date(2026, 0, 1, 23, 30))).toBe(false);
    expect(gateBlocks(true, "22:00", "02:00", new Date(2026, 0, 1, 12, 0))).toBe(true);
  });
});

describe("operation modes (Sniper / Conservador / Agressivo)", () => {
  it("defines Sniper 90–95 (default, confiança do utilizador 95%), Conservador 80–85, Agressivo 70–75", () => {
    expect(OPERATION_MODES.sniper).toMatchObject({ min: 90, max: 95, default: 95 });
    expect(OPERATION_MODES.conservador).toMatchObject({ min: 80, max: 85, default: 80 });
    expect(OPERATION_MODES.agressivo).toMatchObject({ min: 70, max: 75, default: 70 });
    expect(DEFAULT_OPERATION_MODE).toBe("sniper");
  });
  it("clamps confidence values into the mode range", () => {
    expect(clampConfidenceForMode("sniper", 50)).toBe(90);
    expect(clampConfidenceForMode("sniper", 99)).toBe(95);
    expect(clampConfidenceForMode("conservador", 80)).toBe(80);
    expect(clampConfidenceForMode("conservador", 100)).toBe(85);
    expect(clampConfidenceForMode("agressivo", 74)).toBe(74);
    expect(clampConfidenceForMode("agressivo", 100)).toBe(75);
    expect(clampConfidenceForMode("agressivo", NaN)).toBe(70);
  });
});

describe("mode isolation: each mode has its own signal logic", () => {
  it("maps exactly one strategy family per contract mode", () => {
    expect(STRATEGIES_BY_MODE.multiplier).toEqual(["ai"]);
    expect(STRATEGIES_BY_MODE.accumulator).toEqual(["accumulator"]);
    expect(STRATEGIES_BY_MODE.rise_fall).toEqual(["bollinger", "momentum"]);
    expect(STRATEGIES_BY_MODE.digit).toEqual(["even_odd"]);
  });
  it("analyze('ai') never returns a tick signal", () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ quote: 100 + i * 0.1, pipSize: 2 }));
    const sig = analyze("ai", points, 10);
    expect(sig.contractType).toBeNull();
    expect(sig.reason).toMatch(/Entrada imediata/);
  });
});

describe("multiplier immediate entry: no AI gate, no score gate (MULTUP only)", () => {
  it("repeats immediate $1 MULTUP orders until the daily profit goal — no AI, no score", () => {
    const cfg = { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.002, multStopLoss: 0.5 };
    const r: RiskConfig = { ...risk, stake: 1, dailyProfitGoal: 0.01, dailyLossLimit: 10, scheduleEnabled: false };
    let dailyPnl = 0;
    let trades = 0;
    // A entrada é imediata: sem pontuação, sem veredito da IA, sem confiança mínima.
    // O ciclo do hook: abre MULTUP → fecha em +0,002 → reabre na hora.
    while (dailyStopReason(r, dailyPnl) === null && trades < 20) {
      const params = buildProposalParams({
        mode: "multiplier",
        direction: "CALL",
        stake: 1,
        currency: "USD",
        symbol: "R_100",
        contract: cfg,
      });
      expect(params["contract_type"]).toBe("MULTUP");
      expect(shouldEarlySell(0.002, cfg.multTakeProfit, cfg.multStopLoss, cfg.earlySell)).toBe(true);
      dailyPnl = Math.round((dailyPnl + 0.002) * 10000) / 10000;
      trades++;
    }
    expect(trades).toBe(5); // 5 × $0,002 = $0,01 = meta diária
    expect(dailyStopReason(r, dailyPnl)).toBe("daily_profit_goal");
  });

  it("buildProposalParams forces MULTUP even when asked for PUT (always up)", () => {
    const params = buildProposalParams({
      mode: "multiplier",
      direction: "PUT",
      stake: 1,
      currency: "USD",
      symbol: "R_100",
      contract: DEFAULT_CONTRACT_CONFIG,
    });
    expect(params["contract_type"]).toBe("MULTUP");
  });

  it("daily loss limit stops the immediate cycle", () => {
    const r: RiskConfig = { ...risk, stake: 1, dailyProfitGoal: 10, dailyLossLimit: 10, scheduleEnabled: false };
    let dailyPnl = 0;
    let trades = 0;
    // Cada ordem fecha no stop loss de -0,50 (sem recuperação).
    while (dailyStopReason(r, dailyPnl) === null && trades < 50) {
      dailyPnl = Math.round((dailyPnl - 0.5) * 10000) / 10000;
      trades++;
    }
    expect(trades).toBe(20); // 20 × -0,50 = -10 = perda máxima do dia
    expect(dailyStopReason(r, dailyPnl)).toBe("daily_loss_limit");
  });

  it("reopen delay: 1,5s between close and next open (anti-duplicate)", () => {
    expect(REOPEN_DELAY_MS).toBe(1500);
    expect(canReopen(null, 10_000)).toBe(true); // nunca houve fecho
    expect(canReopen(10_000, 10_000)).toBe(false); // 0ms depois
    expect(canReopen(10_000, 11_499)).toBe(false); // 1499ms depois
    expect(canReopen(10_000, 11_500)).toBe(true); // 1500ms depois
    expect(canReopen(10_000, 15_000)).toBe(true);
  });
});

describe("market filters (regime + volatility)", () => {
  const pts = (quotes: number[]) => quotes.map((quote) => ({ quote, pipSize: 2 }));

  it("detects a strong uptrend", () => {
    const ctx = analyzeMarket(pts(Array.from({ length: 60 }, (_, i) => 100 + i * 0.3)));
    expect(ctx.enoughData).toBe(true);
    expect(ctx.regime).toBe("trend_up");
    expect(ctx.windowsAgree).toBe(true);
    expect(ctx.agreedDirection).toBe(1);
  });

  it("detects a sideways market", () => {
    const ctx = analyzeMarket(
      pts(Array.from({ length: 60 }, (_, i) => 100 + (i % 4 < 2 ? 0.15 : -0.15))),
    );
    expect(ctx.regime).toBe("sideways");
    expect(ctx.agreedDirection).toBe(0);
  });

  it("blocks reversal in a strong trend and momentum in a sideways market", () => {
    const trend = analyzeMarket(pts(Array.from({ length: 60 }, (_, i) => 100 + i * 0.3)));
    expect(regimeGate("bollinger", trend).ok).toBe(false);
    expect(regimeGate("momentum", trend).ok).toBe(true);
    const side = analyzeMarket(
      pts(Array.from({ length: 60 }, (_, i) => 100 + (i % 4 < 2 ? 0.15 : -0.15))),
    );
    expect(regimeGate("momentum", side).ok).toBe(false);
    expect(regimeGate("bollinger", side).ok).toBe(true);
  });

  it("blocks entries on abnormal volatility and on a dead market", () => {
    const calm = Array.from({ length: 170 }, (_, i) => 100 + Math.sin(i / 5) * 0.05);
    const wild = Array.from({ length: 30 }, (_, i) => 100 + (i % 2 === 0 ? 2 : -2));
    const ctxHigh = analyzeMarket(pts([...calm, ...wild]));
    expect(ctxHigh.volatilityState).toBe("high");
    expect(volatilityGate(ctxHigh).ok).toBe(false);
    const ctxDead = analyzeMarket(pts(Array.from({ length: 60 }, () => 100)));
    expect(ctxDead.volatilityState).toBe("dead");
    expect(volatilityGate(ctxDead).ok).toBe(false);
  });

  it("needs at least 30 ticks of data", () => {
    expect(analyzeMarket(pts([100, 101, 102])).enoughData).toBe(false);
  });
});

describe("two-window confirmation", () => {
  it("bollinger needs the long window to confirm the breakout", () => {
    // Janela curta: breakout para cima; janela longa (30 ticks, volátil): sem desvio claro.
    const base = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 110));
    const spike = [...Array(9).fill(100), 110];
    const points = [...base, ...spike].map((quote) => ({ quote, pipSize: 2 }));
    const sig = analyze("bollinger", points, 10);
    expect(sig.contractType).toBeNull();
    expect(sig.reason).toMatch(/janela longa/);
  });

  it("bollinger enters when both windows agree", () => {
    const points = [...Array(29).fill(100), 110].map((quote) => ({ quote, pipSize: 2 }));
    expect(analyze("bollinger", points, 10).contractType).toBe("PUT");
  });

  it("momentum needs the long window to confirm the trend", () => {
    // Últimos ticks a subir, mas os 20 anteriores a descer.
    const down = Array.from({ length: 20 }, (_, i) => 120 - i);
    const up = [101, 102, 103, 104, 105];
    const points = [...down, ...up].map((quote) => ({ quote, pipSize: 2 }));
    const sig = analyze("momentum", points, 10);
    expect(sig.contractType).toBeNull();
    expect(sig.reason).toMatch(/Janela longa/);
  });
});

describe("pause after consecutive losses (cooldown)", () => {
  it("pauses at the limit and resumes after the cooldown", () => {
    expect(shouldPauseAfterLosses(3, 3)).toBe(true);
    expect(shouldPauseAfterLosses(2, 3)).toBe(false);
    const until = pauseUntilMs(1_000_000, 10);
    expect(until).toBe(1_000_000 + 600_000);
    expect(isPaused(until, 1_000_000 + 599_999)).toBe(true);
    expect(isPaused(until, 1_000_000 + 600_000)).toBe(false);
    expect(isPaused(null, 1_000_000)).toBe(false);
  });

  it("martingale is off by default and the cooldown defaults to 10 minutes", () => {
    expect(DEFAULT_RISK.martingaleEnabled).toBe(false);
    expect(DEFAULT_RISK.lossCooldownMinutes).toBe(10);
  });
});

describe("scoring engine (Bollinger + EMA 9/21 + RSI 14 + ATR + momentum)", () => {
  const pts = (quotes: number[]) => quotes.map((quote) => ({ quote, pipSize: 2 }));

  it("needs at least 30 ticks of data", () => {
    const s = scoreMarket(pts([100, 101, 102]));
    expect(s.classification).toBe("dados insuficientes");
    expect(s.direction).toBeNull();
    expect(s.score).toBe(0);
  });

  it("scores a clean uptrend with direction up and a bounded score", () => {
    const s = scoreMarket(pts(Array.from({ length: 60 }, (_, i) => 100 + i * 0.3)));
    expect(s.direction).toBe("up");
    expect(s.score).toBeGreaterThan(0);
    expect(s.score).toBeLessThanOrEqual(99);
    expect(s.breakdown.length).toBe(6);
    expect(s.breakdown.reduce((a, b) => a + b.points, 0)).toBe(s.score);
    expect(s.indicators.ema9).toBeGreaterThan(s.indicators.ema21);
    expect(s.indicators.rsi14).toBeGreaterThan(50);
  });

  it("detects a dead market as 'mercado parado'", () => {
    const s = scoreMarket(pts(Array.from({ length: 60 }, () => 100)));
    expect(s.classification).toBe("mercado parado");
    expect(s.direction).toBeNull();
  });

  it("detects a sideways market as 'lateral' or 'sem direção'", () => {
    const s = scoreMarket(pts(Array.from({ length: 60 }, (_, i) => 100 + (i % 4 < 2 ? 0.15 : -0.15))));
    expect(["lateral", "sem direção"]).toContain(s.classification);
  });

  it("classifies a true breakout with momentum as 'rompimento verdadeiro'", () => {
    // Subida constante e depois um salto acima da banda superior.
    const base = Array.from({ length: 40 }, (_, i) => 100 + i * 0.2);
    const jump = [108.5, 109, 109.5, 110, 110.5, 111, 111.5, 112, 112.5, 113];
    const s = scoreMarket(pts([...base, ...jump]));
    expect(s.direction).toBe("up");
    expect(["rompimento verdadeiro", "tendência"]).toContain(s.classification);
  });
});

describe("Smart Profit Guardian (MULT)", () => {
  const cfg = DEFAULT_GUARDIAN_CONFIG; // TP 0,002 · SL 0,50 · trailing ligado

  it("sells at the +0,002 take profit, with 1e-9 precision", () => {
    const d = guardianDecision(0.002, 0.002, 0, cfg);
    expect(d.action).toBe("sell");
    expect(d.closeReason).toBe("take_profit");
    // 0,0019 não chega ao alvo — a comparação não arredonda para 2 casas.
    expect(guardianDecision(0.0019, 0.0019, 0, cfg).action).toBe("hold");
  });

  it("holds a negative position and waits for recovery (only SL closes negative)", () => {
    expect(guardianDecision(-0.1, 0, 0, cfg)).toMatchObject({ action: "hold", closeReason: null });
    expect(guardianDecision(-0.49, 0, 0, cfg)).toMatchObject({ action: "hold", closeReason: null });
    expect(guardianDecision(-0.5, 0, 0, cfg)).toMatchObject({ action: "sell", closeReason: "stop_loss" });
    expect(guardianDecision(-0.6, 0, 0, cfg)).toMatchObject({ action: "sell", closeReason: "stop_loss" });
  });

  it("raises the trailing floor as profit grows and sells on the giveback", () => {
    expect(guardianFloor(0.001, cfg)).toBe(0); // abaixo do gatilho 0,002
    expect(guardianFloor(0.002, cfg)).toBe(0.001); // pico − recuo 0,001
    expect(guardianFloor(0.01, cfg)).toBe(0.009);
    // Recuou do pico 0,01 para 0,0015 (abaixo do TP 0,002, mas no piso) → trailing.
    const d = guardianDecision(0.0015, 0.01, 0, cfg);
    expect(d.action).toBe("sell");
    expect(d.closeReason).toBe("trailing_stop");
  });

  it("sells on momentum loss after 3 consecutive declines below half the peak", () => {
    // Pico 0,0018 (abaixo do TP 0,002, por isso ainda está aberto) e lucro
    // a cair para 0,0008 — menos de metade do pico, 3 quedas seguidas.
    const d = guardianDecision(0.0008, 0.0018, 3, cfg);
    expect(d.action).toBe("sell");
    expect(d.closeReason).toBe("momentum_loss");
    // Poucas quedas ou queda pequena: segura.
    expect(guardianDecision(0.0008, 0.0018, 2, cfg).action).toBe("hold");
    expect(guardianDecision(0.0015, 0.0018, 3, cfg).action).toBe("hold");
  });

  it("holds a small positive profit below the target", () => {
    expect(guardianDecision(0.001, 0.001, 0, cfg).action).toBe("hold");
  });
});

describe("journal (diário local + relatório)", () => {
  const entry = (over: Partial<JournalEntry>): JournalEntry => ({
    id: 1,
    at: 1_700_000_000_000,
    symbol: "R_100",
    mode: "multiplier",
    direction: "MULTUP",
    stake: 1,
    score: 91,
    classification: "tendência",
    aiDecision: "MULTUP",
    aiConfidence: 96,
    aiReason: "Pontuação 91 + momentum",
    peakProfit: 0.01,
    pnl: 0.002,
    status: "WIN",
    closeReason: "take_profit",
    ...over,
  });

  it("summarizes wins, losses and the best market conditions", () => {
    const s = summarizeJournal([
      entry({ id: 1 }),
      entry({ id: 2, pnl: -0.5, status: "LOSS", closeReason: "stop_loss", classification: "lateral" }),
      entry({ id: 3, status: "OPEN", pnl: null }),
    ]);
    expect(s.total).toBe(3);
    expect(s.closed).toBe(2);
    expect(s.wins).toBe(1);
    expect(s.winRate).toBe(50);
    expect(s.byClassification.find((r) => r.key === "tendência")?.wins).toBe(1);
    expect(s.byClassification.find((r) => r.key === "lateral")?.wins).toBe(0);
    expect(s.byDirection.find((r) => r.key === "MULTUP")?.trades).toBe(2);
  });

  it("loadJournal returns [] on missing or broken storage", () => {
    expect(loadJournal({ getItem: () => null })).toEqual([]);
    expect(loadJournal({ getItem: () => "not json" })).toEqual([]);
  });
});

describe("precision: PnL at 4 decimals (the 0,002 target)", () => {
  it("accumulates 0,002 profits without losing them to rounding", () => {
    const round4 = (n: number) => Math.round(n * 10000) / 10000;
    let total = 0;
    for (let i = 0; i < 5; i++) total = round4(total + 0.002);
    expect(total).toBe(0.01);
    // Com 2 casas, o mesmo acumulado daria 0,00 — é por isso que o hook usa round4.
    let total2 = 0;
    for (let i = 0; i < 5; i++) total2 = Math.round((total2 + 0.002) * 100) / 100;
    expect(total2).toBe(0);
  });
});

describe("quality gates: simultaneous trades and capital protection", () => {
  it("limits simultaneous open trades to 1 by default on MULT", () => {
    expect(DEFAULT_RISK.maxOpenTrades).toBe(1);
    expect(canOpenNewTrade(0, 1)).toBe(true);
    expect(canOpenNewTrade(1, 1)).toBe(false);
    expect(canOpenNewTrade(0, undefined)).toBe(true);
  });

  it("hard-stops at the daily profit goal and at the daily loss limit", () => {
    const r: RiskConfig = { ...risk, dailyProfitGoal: 10, dailyLossLimit: 10 };
    expect(dailyStopReason(r, 10)).toBe("daily_profit_goal");
    expect(dailyStopReason(r, -10)).toBe("daily_loss_limit");
    expect(dailyStopReason(r, 9.999)).toBeNull();
    expect(dailyStopReason(r, -9.999)).toBeNull();
  });
});

describe("DEMO scenario simulation: full MULT cycle end-to-end", () => {
  it("Immediate open → negative waits → +0,002 closes → reopens until goal (no AI gate)", () => {
    const cfg = { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.002, multStopLoss: 0.5 };
    const r: RiskConfig = { ...risk, stake: 1, dailyProfitGoal: 0.01, dailyLossLimit: 10, scheduleEnabled: false };
    let dailyPnl = 0;
    let trades = 0;
    // 1. Entrada imediata — sem IA, sem pontuação: a ordem MULTUP abre logo.
    expect(
      buildProposalParams({
        mode: "multiplier",
        direction: "CALL",
        stake: 1,
        currency: "USD",
        symbol: "R_100",
        contract: cfg,
      })["contract_type"],
    ).toBe("MULTUP");
    // 2. Posição negativa (−0,10): o Guardian segura e aguarda a recuperação.
    expect(guardianDecision(-0.1, 0, 0, DEFAULT_GUARDIAN_CONFIG).action).toBe("hold");
    // 3. Recupera e bate +0,002 → venda antecipada.
    expect(guardianDecision(0.002, 0.002, 0, DEFAULT_GUARDIAN_CONFIG)).toMatchObject({
      action: "sell",
      closeReason: "take_profit",
    });
    // 4. Ciclo repete até à meta diária de 0,01 (5 × 0,002).
    while (dailyStopReason(r, dailyPnl) === null && trades < 20) {
      expect(shouldEarlySell(0.002, cfg.multTakeProfit, cfg.multStopLoss, cfg.earlySell)).toBe(true);
      dailyPnl = Math.round((dailyPnl + 0.002) * 10000) / 10000;
      trades++;
    }
    expect(trades).toBe(5);
    expect(dailyStopReason(r, dailyPnl)).toBe("daily_profit_goal");
  });

  it("no recovery: the −0,50 stop loss closes the position to protect capital", () => {
    const path = [-0.05, -0.1, -0.2, -0.3, -0.4, -0.49, -0.5];
    for (const p of path.slice(0, -1)) {
      expect(guardianDecision(p, 0, 0, DEFAULT_GUARDIAN_CONFIG).action).toBe("hold");
    }
    expect(guardianDecision(-0.5, 0, 0, DEFAULT_GUARDIAN_CONFIG)).toMatchObject({
      action: "sell",
      closeReason: "stop_loss",
    });
  });

  it("reconnection with an open position: the Guardian keeps tracking it (no double buy)", () => {
    // A ordem já aberta está no mapa de contratos abertos → canOpenNewTrade bloqueia a reentrada.
    expect(canOpenNewTrade(1, 1)).toBe(false);
    // E o Guardian continua a vigiar o contrato existente.
    expect(guardianDecision(0.002, 0.002, 0, DEFAULT_GUARDIAN_CONFIG).action).toBe("sell");
  });
});

describe("notification center (open/close alerts, local history)", () => {
  const fakeStorage = () => {
    const store = new Map<string, string>();
    return {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
  };

  it("appends newest first and caps the history at 100", () => {
    let list: AppNotification[] = [];
    for (let i = 0; i < 105; i++) {
      list = appendNotification(list, {
        at: 1_700_000_000_000 + i,
        kind: i % 2 === 0 ? "open" : "close",
        title: `Ordem ${i}`,
        body: "teste",
      });
    }
    expect(list.length).toBe(100);
    expect(list[0]!.title).toBe("Ordem 104");
    expect(list[99]!.title).toBe("Ordem 5");
    expect(list.map((n) => n.id)).toEqual([...new Set(list.map((n) => n.id))]); // ids únicos
  });

  it("counts unread and marks all as read", () => {
    let list: AppNotification[] = [];
    list = appendNotification(list, { at: 1, kind: "open", title: "Abertura", body: "MULTUP $1" });
    list = appendNotification(list, { at: 2, kind: "close", title: "Fecho WIN", body: "+0,002 USD" });
    expect(countUnread(list)).toBe(2);
    list = markAllRead(list);
    expect(countUnread(list)).toBe(0);
    expect(list.every((n) => n.read)).toBe(true);
  });

  it("persists the history in storage and returns [] on broken data", () => {
    const storage = fakeStorage();
    const list = appendNotification([], { at: 1, kind: "open", title: "Ordem aberta", body: "R_100 · $1 · ×400" });
    saveNotifications(list, storage);
    expect(loadNotifications(storage)).toEqual(list);
    expect(loadNotifications({ getItem: () => "not json", setItem: () => {} })).toEqual([]);
    expect(loadNotifications({ getItem: () => null, setItem: () => {} })).toEqual([]);
  });
});

describe("accumulator chart + single-symbol analysis scope (ACCU)", () => {
  it("analysis scope is always exactly one symbol — accumulator never scans all Volatility", () => {
    for (const mode of ["rise_fall", "digit", "accumulator", "multiplier"] as const) {
      const scope = analysisScopeForMode(mode, "R_100");
      expect(scope.symbols).toEqual(["R_100"]);
    }
    const accu = analysisScopeForMode("accumulator", "R_75");
    expect(accu.symbols).toEqual(["R_75"]);
    expect(accu.label).toContain("R_75");
    expect(accu.label).not.toContain("R_100");
  });

  it("barriers are the REAL per-symbol barrier (3% on Volatility 100 (1s) at 2341)", () => {
    // 3% no 1HZ100V: ±0,03797% × 2341 = ±0,889 pontos — não entrada ±3% (±70 pts).
    const b = accumulatorBarriers(2341, 0.03, "1HZ100V");
    expect(b).not.toBeNull();
    expect(b!.low).toBeCloseTo(2341 - 0.889, 3);
    expect(b!.high).toBeCloseTo(2341 + 0.889, 3);
    expect(b!.halfRange).toBeCloseTo(0.889, 3);
    expect(b!.barrierPct).toBeCloseTo(0.0003797, 7);
    expect(b!.maxTicks).toBe(85);
  });

  it("no measured barrier for unmeasured symbols (R_100) — never invent one", () => {
    expect(accumulatorBarriers(1000, 0.03, "R_100")).toBeNull();
    expect(accumulatorBarrierSpec("R_100", 0.03)).toBeNull();
  });

  it("clamps an out-of-range growth rate to 1–5%", () => {
    expect(accumulatorBarriers(1000, 0.5, "1HZ100V")!.high).toBeCloseTo(1000.3391, 4);
    expect(accumulatorBarriers(1000, 0, "1HZ100V")!.low).toBeCloseTo(999.5669, 4);
  });

  it("progress: growth %, distance to the REAL barrier and progress to take profit", () => {
    const p = accumulatorProgress({
      entrySpot: 2341,
      stake: 1,
      growthRate: 0.03,
      symbol: "1HZ100V",
      takeProfit: 1,
      currentQuote: 2341.5,
      pnl: 0.5,
      ticksElapsed: 10,
    });
    expect(p.growthPct).toBeCloseTo(50, 9);
    expect(p.progressToTp).toBeCloseTo(0.5, 9);
    expect(p.barrierKnown).toBe(true);
    // Preço a 2341,5: a 0,389 da barreira superior (2341,889) e a 1,389 da inferior — a mais próxima é a superior.
    expect(p.nearestBarrier).toBe("high");
    expect(p.distanceToBarrierPct).toBeCloseTo((0.389 / 0.889) * 100, 0);
    expect(p.atRisk).toBe(false);
    expect(p.breached).toBe(false);
  });

  it("flags at-risk when the price is within 25% of the REAL half-range from a barrier", () => {
    const p = accumulatorProgress({
      entrySpot: 2341,
      stake: 1,
      growthRate: 0.03,
      symbol: "1HZ100V",
      takeProfit: 1,
      currentQuote: 2341.8,
      pnl: 0.8,
      ticksElapsed: 20,
    });
    expect(p.atRisk).toBe(true);
    expect(p.breached).toBe(false);
  });

  it("flags breached when the price leaves the REAL range", () => {
    const p = accumulatorProgress({
      entrySpot: 2341,
      stake: 1,
      growthRate: 0.03,
      symbol: "1HZ100V",
      takeProfit: 1,
      currentQuote: 2342.0,
      pnl: -1,
      ticksElapsed: 5,
    });
    expect(p.breached).toBe(true);
    expect(p.distanceToBarrierPct).toBe(0);
  });

  it("without a known barrier (R_100) the risk stays neutral but TP progress works", () => {
    const p = accumulatorProgress({
      entrySpot: 1000,
      stake: 1,
      growthRate: 0.03,
      symbol: "R_100",
      takeProfit: 1,
      currentQuote: 1005,
      pnl: 0.5,
      ticksElapsed: 10,
    });
    expect(p.barrierKnown).toBe(false);
    expect(p.distanceToBarrierPct).toBeNull();
    expect(p.atRisk).toBe(false);
    expect(p.breached).toBe(false);
    expect(p.progressToTp).toBeCloseTo(0.5, 9);
  });

  it("counts ticks elapsed since the order opened", () => {
    const ticks = [{ epoch: 100 }, { epoch: 101 }, { epoch: 102 }, { epoch: 103 }];
    expect(accumulatorTicksElapsed(ticks, 101_000)).toBe(3);
    expect(accumulatorTicksElapsed(ticks, 200_000)).toBe(0);
  });
});

describe("chart Y domain: current price and series min/max always in frame", () => {
  it("includes the current price even when it is outside the series range", () => {
    const [lo, hi] = chartYDomain([100, 101, 102, 103], 2);
    expect(lo).toBeLessThan(100);
    expect(hi).toBeGreaterThan(103);
    // Preço atual fora da série (ex.: último tick a 105) tem de caber.
    const [lo2, hi2] = chartYDomain([100, 101, 102, 103, 105], 2);
    expect(lo2).toBeLessThan(100);
    expect(hi2).toBeGreaterThan(105);
  });

  it("includes the accumulator barriers (band wider than the series)", () => {
    // Série estreita (100–101) dentro da faixa 97–103: o domínio cobre a faixa.
    const [lo, hi] = chartYDomain([100, 100.5, 101, 97, 103], 2);
    expect(lo).toBeLessThan(97);
    expect(hi).toBeGreaterThan(103);
    // Folga curta: sem espaço vazio excessivo acima da linha.
    expect(hi - 103).toBeLessThan((103 - 97) * 0.2);
    expect(97 - lo).toBeLessThan((103 - 97) * 0.2);
  });

  it("opens a flat series ±1 pip so the line never sits on the min label", () => {
    const [lo, hi] = chartYDomain([473.37, 473.37, 473.37], 2);
    expect(lo).toBeCloseTo(473.36, 9);
    expect(hi).toBeCloseTo(473.38, 9);
  });

  it("falls back to a safe domain with no finite values", () => {
    expect(chartYDomain([], 2)).toEqual([0, 1]);
    expect(chartYDomain([Number.NaN], 2)).toEqual([0, 1]);
  });
});
