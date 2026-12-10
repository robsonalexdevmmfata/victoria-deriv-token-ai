import { describe, expect, it } from "vitest";
import { FOREX_DURATIONS, forexRiskReason, freshForexCandle } from "./forex";
import { DEFAULT_RISK } from "./risk";

const safe = {
  risk: { ...DEFAULT_RISK }, stats: { totalPnl: 0, consecutiveLosses: 0 },
  dailyPnl: 0, balance: 100, openStakes: [] as number[], sameSymbolOpen: false, paused: false,
};
describe("Forex Demo", () => {
  it("permite apenas M1, M2 e M5", () => { expect(FOREX_DURATIONS).toEqual([1, 2, 5]); });
  it("entra só na vela nova, nunca com vela futura ou atrasada", () => {
    expect(freshForexCandle(120, 180)).toBe(true);
    expect(freshForexCandle(120, 195)).toBe(true);
    expect(freshForexCandle(120, 196)).toBe(false);
    expect(freshForexCandle(180, 200)).toBe(false);
    expect(freshForexCandle(null, 200)).toBe(false);
  });
  it("autoriza entrada base dentro dos limites", () => { expect(forexRiskReason(safe)).toBeNull(); });
  it("não repete ordem no mesmo ativo", () => { expect(forexRiskReason({ ...safe, sameSymbolOpen: true })).not.toBeNull(); });
  it("respeita o limite global de uma ordem", () => { expect(forexRiskReason({ ...safe, openStakes: [1] })).not.toBeNull(); });
  it("bloqueia saldo insuficiente", () => { expect(forexRiskReason({ ...safe, balance: 0.5 })).not.toBeNull(); });
  it("respeita o teto por operação sem reduzir silenciosamente a entrada", () => {
    expect(forexRiskReason({ ...safe, risk: { ...safe.risk, stake: 11, maxStake: 10 } })).not.toBeNull();
  });
  it("reserva a perda possível antes do limite diário", () => {
    expect(forexRiskReason({ ...safe, dailyPnl: -9.5 })).not.toBeNull();
    expect(forexRiskReason({ ...safe, dailyPnl: -9 })).toBeNull();
  });
  it("para na meta diária de 10 USD", () => { expect(forexRiskReason({ ...safe, dailyPnl: 10 })).not.toBeNull(); });
  it("pausa após três perdas consecutivas", () => {
    expect(forexRiskReason({ ...safe, stats: { totalPnl: -3, consecutiveLosses: 3 } })).not.toBeNull();
  });
  it("respeita o horário configurado", () => {
    expect(forexRiskReason({ ...safe, risk: { ...safe.risk, scheduleEnabled: true }, now: new Date(2026, 11, 10, 8, 0) })).not.toBeNull();
  });
});