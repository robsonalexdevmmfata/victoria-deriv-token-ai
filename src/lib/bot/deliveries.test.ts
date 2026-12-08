/**
 * deliveries.test.ts — Testes das entregas de 08/12/2026:
 * 1. Fecho rápido do Acumulador (TP Stop 0,21, editável, saída por barreira).
 * 2. Cards de wins/losses + persistência do histórico em localStorage.
 * 3. Mercados reais (não OTC): indicadores e lista de símbolos.
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONTRACT_CONFIG,
  buildProposalParams,
  shouldEarlySell,
} from "./contracts";
import { closeReasonLabel } from "./guardian";
import {
  ACCU_EARLY_EXIT_BARRIER_ZONE_PCT,
  ACCU_EARLY_EXIT_MIN_TP_FRACTION,
  accumulatorProgress,
  DEFAULT_ACCU_GROWTH_RATE,
  shouldExitAccuEarly,
} from "./accumulator";
import { summarizeJournal, type JournalEntry } from "./journal";
import { marketTemperature } from "./market-temperature";
import {
  formatRealMarketCode,
  loadRealWatchlist,
  REAL_MARKETS,
  isRealMarketCode,
  realMarketName,
  saveRealWatchlist,
} from "./real-markets";
import { scoreMarket } from "./scoring";
import { loadTrades, saveTrades, summarizeTrades, type TradesSummary } from "./trades-store";
import { bollinger, computeIndicators, macd, rsi } from "./indicators";
import type { TradeRow } from "@/hooks/use-victoria-bot";

const fakeStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
};

const trade = (over: Partial<TradeRow>): TradeRow => ({
  id: 1,
  time: 1_700_000_000_000,
  symbol: "R_100",
  type: "ACCU",
  mode: "accumulator",
  entry: 1000,
  exit: null,
  stake: 1,
  pnl: null,
  status: "OPEN",
  maxPayout: null,
  soldEarly: false,
  peakProfit: 0,
  sellPrice: null,
  entryReason: "Faixa estreita",
  closeReason: null,
  ...over,
});

describe("ENTREGA 1 — fecho rápido do Acumulador (TP Stop 0,21)", () => {
  it("o padrão do TP Stop do ACCU é 0,21 (não 1,00)", () => {
    expect(DEFAULT_CONTRACT_CONFIG.accuTakeProfit).toBe(0.21);
  });

  it("fecha em P/L +0,21 e segura em +0,209", () => {
    expect(shouldEarlySell(0.21, 0.21, 0.001, true)).toBe(true);
    expect(shouldEarlySell(0.209, 0.21, 0.001, true)).toBe(false);
    expect(shouldEarlySell(0.2099, 0.21, 0.001, true)).toBe(false);
    expect(shouldEarlySell(0.3, 0.21, 0.001, true)).toBe(true);
  });

  it("o TP Stop editável é respeitado (valor digitado pelo utilizador)", () => {
    // Utilizador baixou o TP para 0,15: fecha a 0,15, não espera por 0,21.
    expect(shouldEarlySell(0.15, 0.15, 0.001, true)).toBe(true);
    expect(shouldEarlySell(0.149, 0.15, 0.001, true)).toBe(false);
    // Utilizador subiu o TP para 0,50: 0,21 já não fecha.
    expect(shouldEarlySell(0.21, 0.5, 0.001, true)).toBe(false);
    expect(shouldEarlySell(0.5, 0.5, 0.001, true)).toBe(true);
    // A proposta da Deriv leva o valor editado no limit_order.
    const p = buildProposalParams({
      mode: "accumulator",
      direction: "ACCU",
      stake: 1,
      currency: "USD",
      symbol: "R_100",
      contract: { ...DEFAULT_CONTRACT_CONFIG, accuTakeProfit: 0.15 },
    });
    expect(p["limit_order"]).toMatchObject({ take_profit: 0.15 });
  });

  it("a Margem Stop Loss continua 0,001 por padrão", () => {
    expect(DEFAULT_CONTRACT_CONFIG.accuStopLoss).toBe(0.001);
    expect(shouldEarlySell(-0.001, 0.21, 0.001, true)).toBe(true);
    expect(shouldEarlySell(-0.0009, 0.21, 0.001, true)).toBe(false);
  });
});

describe("ENTREGA 1 — saída antecipada por aproximação da barreira REAL", () => {
  // Entrada 2341, growth 3% no Volatility 100 (1s) → barreira ±0,03797% =
  // ±0,889 pts (2340,111 / 2341,889). Preço a 2341,8 está a 0,089 da
  // barreira superior = 10% da meia-faixa REAL → zona de risco (< 25%).
  const base = {
    entrySpot: 2341,
    growthRate: 0.03,
    symbol: "1HZ100V",
    takeProfit: 0.21,
    currentQuote: 2341.8,
  };

  it("vende o lucro parcial quando o preço encosta na barreira REAL", () => {
    expect(shouldExitAccuEarly({ ...base, pnl: 0.15 })).toBe(true); // ≥ metade do TP (0,105)
    expect(shouldExitAccuEarly({ ...base, pnl: 0.21 })).toBe(true);
  });

  it("segura com lucro pequeno (< metade do TP) mesmo perto da barreira", () => {
    expect(shouldExitAccuEarly({ ...base, pnl: 0.1 })).toBe(false);
    expect(shouldExitAccuEarly({ ...base, pnl: 0.05 })).toBe(false);
  });

  it("segura com lucro parcial quando o preço está longe da barreira", () => {
    // Preço a 2341,1: a 0,789 da barreira superior = 88,8% da meia-faixa (seguro).
    expect(shouldExitAccuEarly({ ...base, currentQuote: 2341.1, pnl: 0.15 })).toBe(false);
  });

  it("não vende no negativo nem com a faixa já rompida", () => {
    expect(shouldExitAccuEarly({ ...base, pnl: -0.5 })).toBe(false);
    expect(shouldExitAccuEarly({ ...base, currentQuote: 2342.0, pnl: 0.15 })).toBe(false);
  });

  it("não dispara sem barreira conhecida (R_100 sem leitura ao vivo)", () => {
    expect(
      shouldExitAccuEarly({ ...base, symbol: "R_100", entrySpot: 480, currentQuote: 480.1, pnl: 0.15 }),
    ).toBe(false);
  });

  it("constantes da regra: metade do TP e zona de 25% da meia-faixa REAL", () => {
    expect(ACCU_EARLY_EXIT_MIN_TP_FRACTION).toBe(0.5);
    expect(ACCU_EARLY_EXIT_BARRIER_ZONE_PCT).toBe(25);
    // Coerência com o progresso: a 2341,8 a distância é < 25% (atRisk).
    const p = accumulatorProgress({
      entrySpot: 2341,
      stake: 1,
      growthRate: 0.03,
      symbol: "1HZ100V",
      takeProfit: 0.21,
      currentQuote: 2341.8,
      pnl: 0.15,
      ticksElapsed: 5,
    });
    expect(p.atRisk).toBe(true);
    expect(p.distanceToBarrierPct).toBeLessThan(25);
  });
});

describe("ENTREGA 1 — rótulos dinâmicos do diário e do painel", () => {
  it("TP Stop mostra o valor configurado (0,21 por padrão)", () => {
    expect(closeReasonLabel("take_profit", { takeProfit: 0.21, mode: "accumulator" })).toBe(
      "TP Stop +0.21",
    );
    expect(closeReasonLabel("take_profit", { takeProfit: 0.15, mode: "accumulator" })).toBe(
      "TP Stop +0.15",
    );
  });

  it("Margem Stop Loss mostra o valor configurado", () => {
    expect(closeReasonLabel("stop_loss", { stopLoss: 0.001, mode: "accumulator" })).toBe(
      "Margem Stop Loss -0.001",
    );
    expect(closeReasonLabel("stop_loss", { stopLoss: 0.05, mode: "accumulator" })).toBe(
      "Margem Stop Loss -0.050",
    );
  });

  it("Multiplicador mostra os seus próprios valores (não os do ACCU)", () => {
    expect(closeReasonLabel("take_profit", { takeProfit: 0.002, mode: "multiplier" })).toBe(
      "Take Profit +0.002",
    );
    expect(closeReasonLabel("stop_loss", { stopLoss: 0.5, mode: "multiplier" })).toBe(
      "Stop Loss -0.50",
    );
    // Mudar o TP do Multiplicador muda o rótulo — nunca um valor fixo.
    expect(closeReasonLabel("take_profit", { takeProfit: 0.05, mode: "multiplier" })).toBe(
      "Take Profit +0.050",
    );
  });

  it("outros motivos têm rótulo fixo em linguagem simples", () => {
    expect(closeReasonLabel("trailing_stop")).toBe("Trailing stop");
    expect(closeReasonLabel("momentum_loss")).toBe("Perda de momentum");
    expect(closeReasonLabel("barrier_exit")).toBe("Saída antecipada — perto da barreira");
    expect(closeReasonLabel("expired")).toBe("Contrato expirado");
  });
});

describe("ENTREGA 2 — cards de wins/losses e persistência do histórico", () => {
  const history: TradeRow[] = [
    trade({ id: 1, status: "WIN", pnl: 0.21, closeReason: "take_profit" }),
    trade({ id: 2, status: "WIN", pnl: 0.21, closeReason: "take_profit" }),
    trade({ id: 3, status: "LOSS", pnl: -1, closeReason: "stop_loss" }),
    trade({ id: 4, status: "OPEN", pnl: 0.1 }),
  ];

  it("calcula vitórias, derrotas e taxa de acerto do histórico (25 ordens: 10/15 = 40%)", () => {
    const s: TradesSummary = summarizeTrades(history);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    expect(s.closed).toBe(3);
    expect(s.winRate).toBeCloseTo(66.67, 1);
    expect(s.open).toBe(1);
    expect(s.totalPnl).toBeCloseTo(-0.58, 9);
    // O diário histórico real (25 ordens, 10 ganhos/15 perdas, 40%):
    const diary = Array.from({ length: 25 }, (_, i) =>
      trade({ id: i + 1, status: i < 10 ? "WIN" : "LOSS", pnl: i < 10 ? 0.21 : -1 }),
    );
    const d = summarizeTrades(diary);
    expect(d.wins).toBe(10);
    expect(d.losses).toBe(15);
    expect(d.winRate).toBe(40);
  });

  it("cards a zero sem histórico", () => {
    const s = summarizeTrades([]);
    expect(s).toMatchObject({ wins: 0, losses: 0, closed: 0, winRate: 0, totalPnl: 0, open: 0 });
  });

  it("persiste o histórico em localStorage e repõe-no ao recarregar", () => {
    const storage = fakeStorage();
    expect(loadTrades(storage)).toEqual([]);
    saveTrades(history, storage);
    const restored = loadTrades(storage);
    expect(restored).toHaveLength(4);
    expect(restored[0]!.status).toBe("WIN");
    expect(restored[0]!.pnl).toBe(0.21);
    expect(restored[0]!.closeReason).toBe("take_profit");
    expect(restored[3]!.status).toBe("OPEN");
    // Os cards calculados do histórico reposto são os mesmos.
    expect(summarizeTrades(restored).wins).toBe(2);
  });

  it("loadTrades devolve [] com armazenamento vazio ou corrompido", () => {
    expect(loadTrades(fakeStorage())).toEqual([]);
    expect(loadTrades({ getItem: () => "not json", setItem: () => {} })).toEqual([]);
    expect(loadTrades({ getItem: () => null, setItem: () => {} })).toEqual([]);
  });
});

describe("ENTREGA 3 — indicadores dos mercados reais", () => {
  const rising = Array.from({ length: 60 }, (_, i) => 100 + i * 0.5);
  const flat = Array.from({ length: 60 }, () => 100);

  it("RSI 14 sobe numa tendência de alta e fica neutro no mercado parado", () => {
    const up = rsi(rising, 14);
    expect(up).not.toBeNull();
    expect(up!).toBeGreaterThan(70);
    expect(rsi(flat, 14)).toBe(50);
    expect(rsi([100, 101], 14)).toBeNull();
  });

  it("MACD positivo numa tendência de alta e nulo com poucos dados", () => {
    const m = macd(rising);
    expect(m).not.toBeNull();
    expect(m!.line).toBeGreaterThan(0);
    expect(m!.histogram).toBeDefined();
    expect(macd([100, 101, 102])).toBeNull();
  });

  it("Médias Móveis 20/50 e Bollinger com dados suficientes", () => {
    const ind = computeIndicators(rising);
    expect(ind.ma20).not.toBeNull();
    expect(ind.ma50).not.toBeNull();
    expect(ind.ma20!).toBeGreaterThan(ind.ma50!);
    expect(ind.bollinger).not.toBeNull();
    expect(ind.bollinger!.upper).toBeGreaterThan(ind.bollinger!.middle);
    expect(ind.bollinger!.middle).toBeGreaterThan(ind.bollinger!.lower);
    expect(ind.last).toBe(rising[rising.length - 1]);
    const few = computeIndicators([100, 101, 102]);
    expect(few.ma20).toBeNull();
    expect(few.ma50).toBeNull();
    expect(few.bollinger).toBeNull();
    expect(few.rsi14).toBeNull();
  });

  it("Bollinger: o último preço fica dentro das bandas numa série suave", () => {
    const smooth = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i / 3) * 0.5);
    const b = bollinger(smooth, 20, 2);
    expect(b).not.toBeNull();
    expect(smooth[smooth.length - 1]!).toBeLessThanOrEqual(b!.upper);
    expect(smooth[smooth.length - 1]!).toBeGreaterThanOrEqual(b!.lower);
  });
});

describe("ENTREGA 3 — lista de mercados reais (não OTC)", () => {
  it("inclui EUR/USD, GBP/USD, BTC/USD e ETH/USD com códigos Deriv", () => {
    const codes = REAL_MARKETS.map((m) => m.code);
    expect(codes).toContain("frxEURUSD");
    expect(codes).toContain("frxGBPUSD");
    expect(codes).toContain("cryBTCUSD");
    expect(codes).toContain("cryETHUSD");
    // ADA é ADA/USD na Deriv (não ADA/USDT): não há código USDT na lista.
    expect(codes.some((c) => c.toUpperCase().includes("USDT"))).toBe(false);
  });

  it("ADA/USD e SOL/USD foram removidos — não são subjacentes de opções na Deriv", () => {
    // Existem como CFD no MT5, mas o `active_symbols` da API de opções não
    // os devolve — o painel marcava-os "não listado pela Deriv".
    const codes = REAL_MARKETS.map((m) => m.code);
    expect(codes).not.toContain("cryADAUSD");
    expect(codes).not.toContain("crySOLUSD");
    expect(REAL_MARKETS.length).toBe(6);
  });

  it("nenhum símbolo é OTC/sintético (sem R_ nem 1HZ)", () => {
    for (const m of REAL_MARKETS) {
      expect(m.code).not.toMatch(/^R_/);
      expect(m.code).not.toMatch(/^1HZ/);
      expect(isRealMarketCode(m.code)).toBe(true);
    }
    expect(isRealMarketCode("R_100")).toBe(false);
    expect(REAL_MARKETS.length).toBeGreaterThanOrEqual(6);
  });

  it("cobre Forex e cripto", () => {
    expect(REAL_MARKETS.filter((m) => m.kind === "forex").length).toBeGreaterThanOrEqual(2);
    expect(REAL_MARKETS.filter((m) => m.kind === "crypto").length).toBeGreaterThanOrEqual(2);
  });
});

describe("CORREÇÃO — P/L total do Diário (não a média)", () => {
  const entry = (over: Partial<JournalEntry>): JournalEntry => ({
    id: 1,
    at: 1_700_000_000_000,
    symbol: "R_100",
    mode: "accumulator",
    direction: "ACCU",
    stake: 1,
    score: 80,
    classification: "lateral",
    aiDecision: null,
    aiConfidence: null,
    aiReason: null,
    peakProfit: 0,
    pnl: null,
    status: "WIN",
    closeReason: null,
    ...over,
  });

  it("o resumo expõe o total (soma) e a média separados", () => {
    // Sessão ao vivo 08/12/2026: 22 vitórias de +0,23 e 8 derrotas de -1,00.
    const entries = [
      ...Array.from({ length: 22 }, (_, i) => entry({ id: i + 1, pnl: 0.23, status: "WIN" as const })),
      ...Array.from({ length: 8 }, (_, i) => entry({ id: 100 + i, pnl: -1, status: "LOSS" as const })),
    ];
    const s = summarizeJournal(entries);
    expect(s.closed).toBe(30);
    expect(s.totalPnl).toBeCloseTo(22 * 0.23 - 8, 9);
    expect(s.avgPnl).toBeCloseTo((22 * 0.23 - 8) / 30, 2);
    // A média (-0,10) NÃO é o total (-2,94) — o painel mostra os dois.
    expect(s.totalPnl).not.toBeCloseTo(s.avgPnl, 1);
  });

  it("o total soma as antigas e a sessão (-0,19 + -2,94 = -3,13)", () => {
    const entries = [
      entry({ id: 1, pnl: -0.19, status: "LOSS" as const }),
      ...Array.from({ length: 22 }, (_, i) => entry({ id: 10 + i, pnl: 0.23, status: "WIN" as const })),
      ...Array.from({ length: 8 }, (_, i) => entry({ id: 100 + i, pnl: -1, status: "LOSS" as const })),
    ];
    expect(summarizeJournal(entries).totalPnl).toBeCloseTo(-3.13, 9);
  });
});

describe("CORREÇÃO — RSI de fonte única (painel e IA)", () => {
  it("computeIndicators e scoreMarket dão o mesmo RSI 14 nos mesmos ticks", () => {
    const rising = Array.from({ length: 60 }, (_, i) => 100 + i * 0.3 + (i % 3) * 0.1);
    const panel = computeIndicators(rising).rsi14;
    const ai = scoreMarket(rising.map((q) => ({ quote: q, pipSize: 2 }))).indicators.rsi14;
    expect(panel).not.toBeNull();
    expect(ai).toBeCloseTo(panel!, 0);
  });

  it("o RSI é 100 só com subidas e 0 só com descidas nos últimos 14 ticks", () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    const down = Array.from({ length: 30 }, (_, i) => 200 - i);
    expect(computeIndicators(up).rsi14).toBe(100);
    expect(computeIndicators(down).rsi14).toBe(0);
    expect(scoreMarket(up.map((q) => ({ quote: q, pipSize: 2 }))).indicators.rsi14).toBe(100);
    expect(scoreMarket(down.map((q) => ({ quote: q, pipSize: 2 }))).indicators.rsi14).toBe(0);
  });
});

describe("CRESCIMENTO PADRÃO 1% — a taxa não muda o stake", () => {
  it("o padrão é 1% (era 3%)", () => {
    expect(DEFAULT_CONTRACT_CONFIG.growthRate).toBe(0.01);
    expect(DEFAULT_ACCU_GROWTH_RATE).toBe(0.01);
    expect(DEFAULT_CONTRACT_CONFIG.accuTakeProfit).toBe(0.21);
  });

  it("a proposta leva o mesmo stake em qualquer taxa", () => {
    const base = { mode: "accumulator" as const, direction: "ACCU" as const, stake: 1, currency: "USD", symbol: "1HZ100V" };
    const p1 = buildProposalParams({ ...base, contract: { ...DEFAULT_CONTRACT_CONFIG, growthRate: 0.01 } });
    const p5 = buildProposalParams({ ...base, contract: { ...DEFAULT_CONTRACT_CONFIG, growthRate: 0.05 } });
    expect(p1["amount"]).toBe(1);
    expect(p5["amount"]).toBe(1);
    expect(p1["growth_rate"]).toBe(0.01);
    expect(p5["growth_rate"]).toBe(0.05);
  });
});

describe("TEMPERATURA DO MERCADO (mercados reais)", () => {
  it("subida constante com RSI alto → Quente, sentimento compra", () => {
    const rising = Array.from({ length: 60 }, (_, i) => 100 + i * 0.3);
    const t = marketTemperature(rising);
    expect(t).not.toBeNull();
    expect(t!.temperature).toBe("Quente");
    expect(t!.sentiment).toBe("compra");
    expect(t!.rsi14).toBeGreaterThan(65);
  });

  it("mercado a acalmar com RSI neutro → Frio", () => {
    const prices = [
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 100.5)),
      ...Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 100.2 : 100.25)),
    ];
    const t = marketTemperature(prices);
    expect(t).not.toBeNull();
    expect(t!.temperature).toBe("Frio");
    expect(t!.volRatio).toBeLessThan(0.7);
  });

  it("sem 30 preços não há temperatura", () => {
    expect(marketTemperature([100, 101, 102])).toBeNull();
  });
});

describe("WATCHLIST DE MERCADOS REAIS — nomes e persistência", () => {
  it("formata códigos Deriv em nomes (frxEURUSD → EUR/USD)", () => {
    expect(formatRealMarketCode("frxEURUSD")).toBe("EUR/USD");
    expect(formatRealMarketCode("cryBTCUSD")).toBe("BTC/USD");
    expect(formatRealMarketCode("crySOLUSD")).toBe("SOL/USD");
    expect(realMarketName("frxEURUSD")).toBe("EUR/USD");
  });

  it("a watchlist padrão é EUR/USD + BTC/USD e persiste", () => {
    const storage = fakeStorage();
    expect(loadRealWatchlist(storage)).toEqual(["frxEURUSD", "cryBTCUSD"]);
    saveRealWatchlist(["cryETHUSD", "frxGBPUSD", "cryBTCUSD"], storage);
    expect(loadRealWatchlist(storage)).toEqual(["cryETHUSD", "frxGBPUSD", "cryBTCUSD"]);
    expect(loadRealWatchlist({ getItem: () => "lixo" })).toEqual(["frxEURUSD", "cryBTCUSD"]);
  });
});
