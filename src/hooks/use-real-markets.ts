/**
 * use-real-markets.ts — Dados ao vivo dos mercados reais (não OTC).
 *
 * Abre uma ligação pública própria à Deriv (sem login, sem token) e:
 * 1. pede `active_symbols` para confirmar ao vivo quais os códigos da
 *    lista (`frxEURUSD`, `cryBTCUSD`, …) a Deriv realmente oferece;
 * 2. subscreve o histórico + ticks do símbolo selecionado.
 *
 * Só análise: este hook nunca compra, nunca vende e nunca pede veredito
 * de operação — a IA (motor de pontuação) só lê os ticks para classificar
 * o mercado. A operação nestes mercados ainda não foi testada em demo.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { DerivSocket } from "@/lib/deriv/socket";
import { DERIV_PUBLIC_WS } from "@/lib/deriv/rest";
import type { DerivResponse } from "@/lib/deriv/types";
import { REAL_MARKETS } from "@/lib/bot/real-markets";

export interface RealMarketTick {
  quote: number;
  epoch: number;
  pipSize: number;
}

export type RealMarketVerification = "checking" | "ok" | "failed";

interface ActiveSymbolsItem {
  symbol?: string;
  underlying_symbol?: string;
}

const MAX_TICKS = 300;

export function useRealMarkets() {
  const [symbol, setSymbolState] = useState(REAL_MARKETS[0]!.code);
  const [ticks, setTicks] = useState<RealMarketTick[]>([]);
  /** Códigos confirmados pela Deriv em `active_symbols` (null = ainda sem resposta). */
  const [verified, setVerified] = useState<Set<string> | null>(null);
  const [verification, setVerification] = useState<RealMarketVerification>("checking");
  const [connected, setConnected] = useState(false);

  const socketRef = useRef<DerivSocket | null>(null);
  const symbolRef = useRef(symbol);
  const ticksRef = useRef<RealMarketTick[]>([]);

  const subscribeMarket = useCallback((sock: DerivSocket, sym: string) => {
    sock.fire({ forget_all: "ticks" });
    sock
      .send({ ticks_history: sym, count: 200, end: "latest", style: "ticks" })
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
        ticksRef.current = pts.slice(-MAX_TICKS);
        setTicks(ticksRef.current);
      })
      .catch(() => {});
    sock.fire({ ticks: sym, subscribe: 1 });
  }, []);

  const onMessage = useCallback((msg: DerivResponse) => {
    if (msg.msg_type === "tick") {
      const t = (msg as unknown as { tick?: { symbol: string; quote: number; epoch: number; pip_size: number } })
        .tick;
      if (!t || t.symbol !== symbolRef.current) return;
      const last = ticksRef.current[ticksRef.current.length - 1];
      if (last && last.epoch >= t.epoch) return;
      ticksRef.current = [
        ...ticksRef.current,
        { quote: t.quote, epoch: t.epoch, pipSize: t.pip_size },
      ].slice(-MAX_TICKS);
      setTicks(ticksRef.current);
    }
  }, []);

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
          })
          .catch(() => setVerification("failed"));
        subscribeMarket(sock, symbolRef.current);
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
      symbolRef.current = sym;
      setSymbolState(sym);
      ticksRef.current = [];
      setTicks([]);
      const sock = socketRef.current;
      if (sock?.isOpen) subscribeMarket(sock, sym);
    },
    [subscribeMarket],
  );

  return { symbol, setSymbol, ticks, verified, verification, connected };
}

export type RealMarkets = ReturnType<typeof useRealMarkets>;
