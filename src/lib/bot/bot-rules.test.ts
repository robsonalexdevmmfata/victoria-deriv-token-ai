import { describe, expect, it } from "vitest";

import { digitFrequency, lastDigit } from "./digits";
import { nextStake, stopReason, validateStart, type RiskConfig } from "./risk";
import { bollinger, momentum, passesFilter } from "./strategies";

const risk: RiskConfig = {
  stake: 1,
  takeProfit: 10,
  stopLoss: 10,
  maxConsecutiveLosses: 3,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
};

const ready = { token: "pat_x", appId: "123", connected: true, authenticated: true, risk };

describe("start safety checks", () => {
  it("blocks start without an API token", () => {
    expect(validateStart({ ...ready, token: "" })).toContain("Insira o Token de API da Deriv.");
  });
  it("blocks start without a Stop Loss", () => {
    expect(validateStart({ ...ready, risk: { ...risk, stopLoss: 0 } }).length).toBeGreaterThan(0);
  });
  it("blocks start without a Take Profit", () => {
    expect(validateStart({ ...ready, risk: { ...risk, takeProfit: NaN } }).length).toBeGreaterThan(0);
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
