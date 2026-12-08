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
}

interface ActiveSymbolsItem {
  symbol?: string;
  underlying_symbol?: string;
  market?: string;
}

const WATCH_TICKS_MAX = 120;
const OBSERVE_INTERVAL_MS = 15_000;
const MAX_OBSERVATIONS = 50;

export function useRealMarkets() {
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
    },
    [updateSymbolTicks],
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
    [updateSymbolTicks],
  );

  useEffect(() => {
    const sock = new DerivSocket({
      getUrl: async () => DERIV_PUBLIC_WS,
      onStatus: (s) => setConnected(s === "connected"),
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
        for (const sym of watchlistRef.current) subscribeSymbol(sock, sym);
      },
    });
    sock.subscribe(onMessage);
    socketRef.current = sock;
    void sock.connect();
    return () => {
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

  // ---------- observador (só análise — nunca opera) ----------
  const evaluateWatchlist = useCallback(() => {
    const now = Date.now();
    const rows: MarketObservation[] = [];
    for (const sym of watchlistRef.current) {
      const ticksFor = watchTicksRef.current[sym] ?? [];
      if (ticksFor.length < 30) continue;
      const points = ticksFor.map((t) => ({ quote: t.quote, pipSize: t.pipSize }));
      const score = scoreMarket(points);
      const temp = marketTemperature(ticksFor.map((t) => t.quote));
      rows.push({
        id: ++observationIdRef.current,
        at: now,
        symbol: sym,
        score: score.score,
        direction: score.direction,
        classification: score.classification,
        temperature: temp?.temperature ?? "—",
        sentiment: temp?.sentiment ?? "—",
        rsi14: temp?.rsi14 ?? score.indicators.rsi14,
      });
    }
    if (rows.length) {
      setObservations((prev) => [...rows, ...prev].slice(0, MAX_OBSERVATIONS));
    }
  }, []);

  const startObserving = useCallback(() => {
    setObserving(true);
    evaluateWatchlist();
  }, [evaluateWatchlist]);

  const stopObserving = useCallback(() => {
    setObserving(false);
  }, []);

  useEffect(() => {
    if (!observing) return;
    const timer = setInterval(evaluateWatchlist, OBSERVE_INTERVAL_MS);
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
  };
}

export type RealMarkets = ReturnType<typeof useRealMarkets>;
