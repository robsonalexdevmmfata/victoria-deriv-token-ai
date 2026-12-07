import { describe, expect, it } from "vitest";

import {
  buildProposalParams,
  clampTickDuration,
  DEFAULT_CONTRACT_CONFIG,
  shouldEarlySell,
} from "./contracts";
import { digitFrequency, lastDigit } from "./digits";
import {
  dailyStopReason,
  nextStake,
  stopReason,
  validateStart,
  withinSchedule,
  type RiskConfig,
} from "./risk";
import { accumulator, analyze, bollinger, momentum, passesFilter } from "./strategies";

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
  it("trips the circuit breaker on max consecutive losses", () => {
    expect(stopReason(risk, { totalPnl: -3, consecutiveLosses: 3 }, 1)).toBe("consecutive_losses");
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
      growth_rate: 0.03,
      limit_order: { take_profit: 1 },
    });
    expect(p).not.toHaveProperty("duration");
  });
  it("multiplier maps direction to MULTUP/MULTDOWN with limits", () => {
    const up = buildProposalParams({ ...base, mode: "multiplier", direction: "CALL" });
    expect(up).toMatchObject({
      contract_type: "MULTUP",
      multiplier: 100,
      duration_unit: "s",
      limit_order: { take_profit: 0.2, stop_loss: 0.5 },
    });
    expect(up).not.toHaveProperty("duration");
    const down = buildProposalParams({ ...base, mode: "multiplier", direction: "PUT" });
    expect(down.contract_type).toBe("MULTDOWN");
  });
  it("multiplier includes the cancellation window when set", () => {
    const p = buildProposalParams({
      ...base,
      mode: "multiplier",
      direction: "CALL",
      contract: { ...DEFAULT_CONTRACT_CONFIG, cancellation: "5m" },
    });
    expect(p.cancellation).toBe("5m");
  });
});

describe("early sell (multiplier / accumulator)", () => {
  it("sells when profit reaches the take profit", () => {
    expect(shouldEarlySell(0.25, 0.2, 0.5, true)).toBe(true);
  });
  it("sells when loss reaches the stop loss", () => {
    expect(shouldEarlySell(-0.6, 0.2, 0.5, true)).toBe(true);
  });
  it("holds below both targets", () => {
    expect(shouldEarlySell(0.1, 0.2, 0.5, true)).toBe(false);
  });
  it("never sells when early sell is disabled", () => {
    expect(shouldEarlySell(0.25, 0.2, 0.5, false)).toBe(false);
  });
  it("never sells without targets", () => {
    expect(shouldEarlySell(0.25, null, null, true)).toBe(false);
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
});

describe("analysis window 1–10 ticks", () => {
  const points = Array.from({ length: 30 }, (_, i) => ({
    quote: 100 + Math.sin(i / 3) * 0.5,
    pipSize: 2,
  }));
  const strategies = ["bollinger", "momentum", "even_odd", "accumulator"] as const;

  it("never produces NaN or out-of-range confidence with window=1", () => {
    for (const s of strategies) {
      const sig = analyze(s, points, 1);
      expect(Number.isNaN(sig.confidence)).toBe(false);
      expect(sig.confidence).toBeGreaterThanOrEqual(0);
      expect(sig.confidence).toBeLessThanOrEqual(99);
      // Janela de 1 tick não tem amostras suficientes: sem entrada, sem erro.
      expect(sig.contractType).toBeNull();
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

describe("multiplier cycle: $1 → TP → venda antecipada → reentrada → meta diária", () => {
  it("repeats $1 orders until the daily profit goal and then stops", () => {
    const cfg = { ...DEFAULT_CONTRACT_CONFIG, multTakeProfit: 0.2, multStopLoss: 0.5 };
    const r: RiskConfig = { ...risk, stake: 1, dailyProfitGoal: 1, dailyLossLimit: 10, scheduleEnabled: false };
    let dailyPnl = 0;
    let lastStake: number | null = null;
    let lastWasLoss = false;
    let trades = 0;
    // Simula o ciclo do hook: cada ordem de $1 fecha com +$0.20 de lucro.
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
      expect(params.contract_type).toBe("MULTUP");
      // Lucro atinge o TP → venda antecipada (o bot vende sem esperar o vencimento).
      expect(shouldEarlySell(0.2, cfg.multTakeProfit, cfg.multStopLoss, cfg.earlySell)).toBe(true);
      dailyPnl = Math.round((dailyPnl + 0.2) * 100) / 100;
      lastStake = stake;
      lastWasLoss = false;
      trades++;
    }
    expect(trades).toBe(5); // 5 × $0.20 = $1.00 = meta diária
    expect(dailyPnl).toBe(1);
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
