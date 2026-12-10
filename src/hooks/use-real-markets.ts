/**
 * use-real-markets.ts — Dados ao vivo dos mercados reais (não OTC).
 *
 * Abre uma ligação pública própria à Deriv (sem login, sem token) e:
 * 1. pede `active_symbols` para confirmar ao vivo quais os códigos da
 *    lista (`frxEURUSD`, `cryBTCUSD`, …) a Deriv realmente oferece — e
 *    para descobrir outros mercados não OTC que se podem adicionar;
 * 2. subscreve o histórico + ticks de cada símbolo da watchlist
 *    (a acompanhar), com o gráfico principal no símbolo selecionado.
 *
 * Só análise: este hook nunca compra, nunca vende e nunca pede veredito
 * de operação — a IA (motor de pontuação) só lê os ticks para classificar
 * o mercado. O "bot" daqui é um OBSERVADOR: quando ligado, avalia os
 * mercados da watchlist de 15 em 15 segundos e escreve no terminal —
 * sem abrir ordens. A operação nestes mercados ainda não foi testada em
 * demo.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DerivSocket } from "@/lib/deriv/socket";
import { DERIV_PUBLIC_WS } from "@/lib/deriv/rest";
import type { DerivResponse } from "@/lib/deriv/types";
import {
  formatRealMarketCode,
  loadRealWatchlist,
  REAL_MARKETS,
  REAL_WATCHLIST_MAX,
  realMarketKindOf,
  saveRealWatchlist,
  type RealMarketKind,
} from "@/lib/bot/real-markets";
import { marketTemperature } from "@/lib/bot/market-temperature";
import { scoreMarket } from "@/lib/bot/scoring";
import { candleSignal, closedCandles, type Candle, type CandleSignal } from "@/lib/bot/candle-signal";
import { freshForexCandle } from "@/lib/bot/forex";

export type ForexTrader = (args: {
  symbol: string;
  direction: "CALL" | "PUT";
  durationMin: 1 | 2 | 5;
  reason: string;
  candles: Candle[];
  confidence: number;
  canExecute: () => boolean;
}) => Promise<{ ok: boolean; message: string }>;

export type ReadPhase = "idle" | "reading" | "ready";

export interface RealMarketTick {
  quote: number;
  epoch: number;
  pipSize: number;
}

export type RealMarketVerification = "checking" | "ok" | "failed";

export interface MarketCandidate {
  code: string;
  name: string;
  kind: RealMarketKind;
}

export interface MarketObservation {
  id: number;
  at: number;
  symbol: string;
  score: number;
  direction: "up" | "down" | null;
  classification: string;
  temperature: string;
  sentiment: string;
  rsi14: number;
  /** Leitura do gráfico M1 (confluência de indicadores). */
  m1: CandleSignal | null;
  /** Resultado da tentativa de ordem (quando o auto-operar está ligado). */
  order?: string;
}

interface ActiveSymbolsItem {
  symbol?: string;
  underlying_symbol?: string;
  market?: string;
}

const WATCH_TICKS_MAX = 120;
const MAX_OBSERVATIONS = 50;
const CANDLES_COUNT = 300;
const CANDLE_CHECK_MS = 3_000;
/** Só entra nos primeiros segundos de uma vela nova. */

export function useRealMarkets(trader?: ForexTrader) {
  const [symbol, setSymbolState] = useState(REAL_MARKETS[0]!.code);
  /** Mercados não OTC a acompanhar (persistida no navegador). */
  const [watchlist, setWatchlistState] = useState<string[]>(() => loadRealWatchlist());
  /** Ticks por símbolo da watchlist (até 120 cada — chegam para RSI 14 e temperatura). */
  const [watchTicks, setWatchTicks] = useState<Record<string, RealMarketTick[]>>({});
  /** Códigos confirmados pela Deriv em `active_symbols` (null = ainda sem resposta). */
  const [verified, setVerified] = useState<Set<string> | null>(null);
  /** Outros mercados não OTC verificados que se podem adicionar com o "+". */
  const [candidates, setCandidates] = useState<MarketCandidate[]>([]);
  const [verification, setVerification] = useState<RealMarketVerification>("checking");
  const [connected, setConnected] = useState(false);
  /** Observador ligado: avalia a watchlist de 15 em 15 s (só análise). */
  const [observing, setObserving] = useState(false);
  const [observations, setObservations] = useState<MarketObservation[]>([]);

  const socketRef = useRef<DerivSocket | null>(null);
  const symbolRef = useRef(symbol);
  const watchlistRef = useRef(watchlist);
  const watchTicksRef = useRef<Record<string, RealMarketTick[]>>({});
  const subIdsRef = useRef<Record<string, string>>({});
  const observationIdRef = useRef(0);
  const traderRef = useRef(trader);
  traderRef.current = trader;
  /** Velas de 1 minuto por símbolo (até 300 — o gráfico "para trás"). */
  const [candles, setCandles] = useState<Record<string, Candle[]>>({});
  const candlesRef = useRef<Record<string, Candle[]>>({});
  const candleSubIdsRef = useRef<Record<string, string>>({});
  const [readPhase, setReadPhase] = useState<ReadPhase>("idle");
  const [historyErrors, setHistoryErrors] = useState<Record<string, string>>({});
  const readReadyRef = useRef(false);
  const observingRef = useRef(false);
  const generationRef = useRef(0);
  const [autoTrade, setAutoTradeState] = useState(false);
  const autoTradeRef = useRef(false);
  const [durationMin, setDurationMinState] = useState<1 | 2 | 5>(1);
  const durationRef = useRef<1 | 2 | 5>(1);
  const lastEpochRef = useRef<Record<string, number>>({});
  const [signals, setSignals] = useState<Record<string, CandleSignal>>({});

  const setAutoTrade = useCallback((v: boolean) => {
    autoTradeRef.current = v;
    setAutoTradeState(v);
  }, []);
  const setDurationMin = useCallback((v: 1 | 2 | 5) => {
    durationRef.current = v;
    setDurationMinState(v);
  }, []);
  const storeCandles = useCallback((sym: string, next: Candle[]) => {
    candlesRef.current = { ...candlesRef.current, [sym]: next.slice(-CANDLES_COUNT) };
    setCandles(candlesRef.current);
  }, []);
  const parseCandles = (msg: unknown, sym: string): Candle[] | null => {
    const m = msg as { candles?: Candle[]; echo_req?: { ticks_history?: string } };
    if (!Array.isArray(m.candles) || m.echo_req?.ticks_history !== sym) return null;
    return m.candles.map((c) => ({
      epoch: Number(c.epoch),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
    }));
  };

  // Ticks do símbolo selecionado (gráfico principal).
  const ticks = useMemo(() => watchTicks[symbol] ?? [], [watchTicks, symbol]);

  const setWatchlist = useCallback((next: string[]) => {
    watchlistRef.current = next;
    setWatchlistState(next);
    saveRealWatchlist(next);
  }, []);

  const updateSymbolTicks = useCallback((sym: string, next: RealMarketTick[]) => {
    watchTicksRef.current = { ...watchTicksRef.current, [sym]: next };
    setWatchTicks(watchTicksRef.current);
  }, []);

  const subscribeSymbol = useCallback(
    (sock: DerivSocket, sym: string) => {
      sock
        .send({ ticks_history: sym, count: WATCH_TICKS_MAX, end: "latest", style: "ticks" })
        .then((msg) => {
          const h = (msg as unknown as { history?: { prices: number[]; times: number[] }; pip_size?: number })
            .history;
          const pip = (msg as unknown as { pip_size?: number }).pip_size ?? 2;
          if (!h || (msg as unknown as { echo_req?: { ticks_history?: string } }).echo_req?.ticks_history !== sym)
            return;
          const pts: RealMarketTick[] = h.prices.map((q, i) => ({
            quote: q,
            epoch: h.times[i] ?? 0,
            pipSize: pip,
          }));
          updateSymbolTicks(sym, pts.slice(-WATCH_TICKS_MAX));
        })
        .catch(() => {});
      // `send` devolve a primeira resposta — que traz o id da subscrição,
      // preciso para a cancelar quando o símbolo sai da watchlist.
      void sock
        .send({ ticks: sym, subscribe: 1 })
        .then((msg) => {
          const id = (msg as unknown as { subscription?: { id?: string } }).subscription?.id;
          if (id) subIdsRef.current = { ...subIdsRef.current, [sym]: id };
        })
        .catch(() => {});
      // Velas de 1 minuto (histórico + atualização ao vivo `ohlc`).
      void sock
        .send({ ticks_history: sym, style: "candles", granularity: 60, count: CANDLES_COUNT, end: "latest", subscribe: 1 })
        .then((msg) => {
          const list = parseCandles(msg, sym);
          if (list) storeCandles(sym, list);
          const id = (msg as unknown as { subscription?: { id?: string } }).subscription?.id;
          if (id) candleSubIdsRef.current = { ...candleSubIdsRef.current, [sym]: id };
        })
        .catch(() => {});
    },
    [updateSymbolTicks, storeCandles],
  );

  const ensureSubscribed = useCallback(
    (sym: string) => {
      const sock = socketRef.current;
      if (!sock?.isOpen) return;
      if (subIdsRef.current[sym]) return;
      subscribeSymbol(sock, sym);
    },
    [subscribeSymbol],
  );

  /** Adiciona um mercado à watchlist (e subscreve-o). Se estiver cheia, sai o mais antigo. */
  const addToWatchlist = useCallback(
    (code: string) => {
      const list = watchlistRef.current;
      if (list.includes(code)) {
        setSymbolState(code);
        symbolRef.current = code;
        return;
      }
      const next = [...list, code].slice(-REAL_WATCHLIST_MAX);
      setWatchlist(next);
      setSymbolState(code);
      symbolRef.current = code;
      ensureSubscribed(code);
    },
    [ensureSubscribed, setWatchlist],
  );

  /** Remove um mercado da watchlist (nunca o selecionado). */
  const removeFromWatchlist = useCallback((code: string) => {
    if (code === symbolRef.current) return;
    const sock = socketRef.current;
    const id = subIdsRef.current[code];
    if (sock?.isOpen && id) sock.fire({ forget: id });
    const cid = candleSubIdsRef.current[code];
    if (sock?.isOpen && cid) sock.fire({ forget: cid });
    const nextCids = { ...candleSubIdsRef.current };
    delete nextCids[code];
    candleSubIdsRef.current = nextCids;
    const nextIds = { ...subIdsRef.current };
    delete nextIds[code];
    subIdsRef.current = nextIds;
    const kept = { ...watchTicksRef.current };
    delete kept[code];
    watchTicksRef.current = kept;
    setWatchTicks(kept);
    setWatchlist(watchlistRef.current.filter((c) => c !== code));
  }, [setWatchlist]);

  const onMessage = useCallback(
    (msg: DerivResponse) => {
      if ((msg.msg_type as string) === "ohlc") {
        const o = (msg as unknown as {
          ohlc?: { symbol: string; open_time: number; open: string; high: string; low: string; close: string; granularity: number };
        }).ohlc;
        if (!o || o.granularity !== 60 || !watchlistRef.current.includes(o.symbol)) return;
        const list = candlesRef.current[o.symbol] ?? [];
        const c: Candle = {
          epoch: Number(o.open_time),
          open: Number(o.open),
          high: Number(o.high),
          low: Number(o.low),
          close: Number(o.close),
        };
        const last = list[list.length - 1];
        if (last && last.epoch === c.epoch) storeCandles(o.symbol, [...list.slice(0, -1), c]);
        else if (!last || c.epoch > last.epoch) storeCandles(o.symbol, [...list, c]);
        return;
      }
      if (msg.msg_type === "tick") {
        const t = (msg as unknown as { tick?: { symbol: string; quote: number; epoch: number; pip_size: number } })
          .tick;
        if (!t || !watchlistRef.current.includes(t.symbol)) return;
        const current = watchTicksRef.current[t.symbol] ?? [];
        const last = current[current.length - 1];
        if (last && last.epoch >= t.epoch) return;
        updateSymbolTicks(
          t.symbol,
          [...current, { quote: t.quote, epoch: t.epoch, pipSize: t.pip_size }].slice(-WATCH_TICKS_MAX),
        );
      }
    },
    [updateSymbolTicks, storeCandles],
  );

  useEffect(() => {
    const sock = new DerivSocket({
      getUrl: async () => DERIV_PUBLIC_WS,
      onStatus: (s) => {
        setConnected(s === "connected");
        if (s !== "connected") {
          generationRef.current++;
          observingRef.current = false;
          readReadyRef.current = false;
          setObserving(false);
          setReadPhase("idle");
        }
      },
      onOpen: () => {
        // Verifica os símbolos ao vivo antes de mostrar os dados.
        void sock
          .send({ active_symbols: "brief" })
          .then((msg) => {
            const list = (
              msg as unknown as { active_symbols?: ActiveSymbolsItem[] }
            ).active_symbols;
            if (!Array.isArray(list)) {
              setVerification("failed");
              return;
            }
            const codes = new Set(list.map((s) => s.symbol ?? s.underlying_symbol ?? ""));
            setVerified(codes);
            setVerification("ok");
            // Candidatos ao "+": outros mercados não OTC verificados.
            const found = new Map<string, MarketCandidate>();
            for (const item of list) {
              const code = item.symbol ?? item.underlying_symbol ?? "";
              const kind = realMarketKindOf(code) ?? (item.market === "forex" ? "forex" : item.market === "cryptocurrency" ? "crypto" : null);
              if (!code || !kind) continue;
              if (!found.has(code)) found.set(code, { code, name: formatRealMarketCode(code), kind });
            }
            setCandidates([...found.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60));
          })
          .catch(() => setVerification("failed"));
        // (Re)subscreve a watchlist — as subscrições morrem no reconnect.
        subIdsRef.current = {};
        candleSubIdsRef.current = {};
        for (const sym of watchlistRef.current) subscribeSymbol(sock, sym);
      },
    });
    sock.subscribe(onMessage);
    socketRef.current = sock;
    void sock.connect();
    return () => {
      generationRef.current++;
      observingRef.current = false;
      readReadyRef.current = false;
      sock.close();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setSymbol = useCallback(
    (sym: string) => {
      // O símbolo selecionado está sempre na watchlist (para o gráfico e
      // para a temperatura); se a lista estiver cheia, sai o mais antigo.
      if (!watchlistRef.current.includes(sym)) {
        const next = [...watchlistRef.current, sym].slice(-REAL_WATCHLIST_MAX);
        setWatchlist(next);
      }
      symbolRef.current = sym;
      setSymbolState(sym);
      ensureSubscribed(sym);
    },
    [ensureSubscribed, setWatchlist],
  );

  // ---------- observador: lê o gráfico M1 e (opcional) opera Forex na Demo ----------
  const evaluateWatchlist = useCallback((force = false) => {
    if (!observingRef.current || !readReadyRef.current || !socketRef.current?.isOpen) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const rows: MarketObservation[] = [];
    const nextSignals: Record<string, CandleSignal> = {};
    for (const sym of watchlistRef.current) {
      const closed = closedCandles(candlesRef.current[sym] ?? [], nowSec);
      const sig = candleSignal(closed);
      nextSignals[sym] = sig;
      const epoch = sig.candleEpoch ?? 0;
      // Só decide uma vez por vela fechada (entra sempre numa vela nova).
      if (!force && lastEpochRef.current[sym] === epoch) continue;
      lastEpochRef.current = { ...lastEpochRef.current, [sym]: epoch };
      const ticksFor = watchTicksRef.current[sym] ?? [];
      const score = ticksFor.length >= 30 ? scoreMarket(ticksFor.map((t) => ({ quote: t.quote, pipSize: t.pipSize }))) : null;
      const temp = ticksFor.length >= 30 ? marketTemperature(ticksFor.map((t) => t.quote)) : null;
      const row: MarketObservation = {
        id: ++observationIdRef.current,
        at: Date.now(),
        symbol: sym,
        score: score?.score ?? sig.confidence,
        direction: sig.direction === "CALL" ? "up" : sig.direction === "PUT" ? "down" : null,
        classification: sig.direction ? `Entrada ${sig.direction === "CALL" ? "Sobe" : "Desce"} ${sig.confidence}%` : (sig.wait ?? "Aguardar"),
        temperature: temp?.temperature ?? "—",
        sentiment: temp?.sentiment ?? "—",
        rsi14: sig.indicators?.rsi14 ?? temp?.rsi14 ?? 0,
        m1: sig,
      };
      const freshCandle = freshForexCandle(sig.candleEpoch, nowSec);
      const trade = traderRef.current;
      if (!force && autoTradeRef.current && sig.direction && freshCandle && trade && realMarketKindOf(sym) === "forex") {
        const dur = durationRef.current;
        const generation = generationRef.current;
        const canExecute = () => observingRef.current && readReadyRef.current && autoTradeRef.current
          && generation === generationRef.current && Boolean(socketRef.current?.isOpen)
          && watchlistRef.current.includes(sym) && durationRef.current === dur
          && freshForexCandle(sig.candleEpoch, Math.floor(Date.now() / 1000));
        row.order = "A enviar ordem…";
        void trade({
          symbol: sym,
          direction: sig.direction,
          durationMin: dur,
          reason: `M1 confluência ${sig.confidence}%: ${sig.reasons.slice(0, 3).join(", ")}`,
          candles: closed,
          confidence: sig.confidence,
          canExecute,
        }).then((res) => {
          setObservations((prev) => prev.map((o) => (o.id === row.id ? { ...o, order: res.message } : o)));
        }).catch(() => {
          setObservations((prev) => prev.map((o) => o.id === row.id ? { ...o, order: "Falha ao enviar ordem — entrada ignorada." } : o));
        });
      } else if (autoTradeRef.current) {
        row.order = realMarketKindOf(sym) !== "forex" ? "Cripto: apenas análise."
          : force ? "Histórico lido — aguardar a próxima vela M1."
          : !freshCandle ? "Entrada ignorada: vela atrasada." : sig.wait ?? "Sem sinal de entrada.";
      }
      rows.push(row);
    }
    setSignals(nextSignals);
    if (rows.length) setObservations((prev) => [...rows, ...prev].slice(0, MAX_OBSERVATIONS));
  }, []);

  /** Antes de operar: volta a ler o gráfico inteiro (300 velas M1) de cada mercado. */
  const readHistory = useCallback(async (generation: number) => {
    const sock = socketRef.current;
    if (!sock?.isOpen) return false;
    readReadyRef.current = false;
    setReadPhase("reading");
    const errors: Record<string, string> = {};
    await Promise.all(
      watchlistRef.current.map((sym) =>
        sock
          .send({ ticks_history: sym, style: "candles", granularity: 60, count: CANDLES_COUNT, end: "latest" })
          .then((msg) => {
            const list = parseCandles(msg, sym);
            if (!list || list.some((c) => !Object.values(c).every(Number.isFinite)) || closedCandles(list, Math.floor(Date.now() / 1000)).length < 60) {
              throw new Error("Histórico M1 insuficiente — sem operação.");
            }
            if (generation === generationRef.current) storeCandles(sym, list);
          })
          .catch((e: unknown) => {
            errors[sym] = e instanceof Error ? e.message : "Falha ao ler histórico M1.";
          }),
      ),
    );
    if (generation !== generationRef.current || !observingRef.current) return false;
    setHistoryErrors(errors);
    if (Object.keys(errors).length) {
      observingRef.current = false;
      setObserving(false);
      setReadPhase("idle");
      return false;
    }
    readReadyRef.current = true;
    setReadPhase("ready");
    return true;
  }, [storeCandles]);

  const startObserving = useCallback(async () => {
    if (observingRef.current) return;
    if (!socketRef.current?.isOpen) {
      setHistoryErrors({ ligação: "Aguarde a ligação aos mercados antes de iniciar." });
      return;
    }
    const generation = ++generationRef.current;
    observingRef.current = true;
    setHistoryErrors({});
    setObserving(true);
    const ready = await readHistory(generation);
    if (!ready || generation !== generationRef.current) return;
    // Marca a vela atual como já lida: a 1.ª entrada só acontece na próxima vela nova.
    evaluateWatchlist(true);
  }, [evaluateWatchlist, readHistory]);

  const stopObserving = useCallback(() => {
    generationRef.current++;
    observingRef.current = false;
    readReadyRef.current = false;
    setObserving(false);
    setReadPhase("idle");
  }, []);

  useEffect(() => {
    if (!observing) return;
    const timer = setInterval(() => evaluateWatchlist(false), CANDLE_CHECK_MS);
    return () => clearInterval(timer);
  }, [observing, evaluateWatchlist]);

  return {
    symbol,
    setSymbol,
    ticks,
    watchlist,
    watchTicks,
    candidates,
    addToWatchlist,
    removeFromWatchlist,
    verified,
    verification,
    connected,
    observing,
    observations,
    startObserving,
    stopObserving,
    candles,
    signals,
    readPhase,
    historyErrors,
    autoTrade,
    setAutoTrade,
    durationMin,
    setDurationMin,
  };
}

export type RealMarkets = ReturnType<typeof useRealMarkets>;
