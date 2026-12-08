/**
 * trades-store.ts — Persistência das operações (histórico) no navegador.
 *
 * As operações (`trades` do hook) viviam só em memória: ao recarregar a
 * página o histórico sumia e os cards de vitórias/derrotas do topo
 * voltavam a zero. Agora ficam guardadas em localStorage (só no navegador
 * do utilizador, sem backend): ao abrir o painel, o histórico anterior é
 * reposto e os cards mostram o desempenho da sessão e do histórico salvo.
 *
 * Cada operação guarda data/hora, símbolo, tipo, entrada, P/L e motivo do
 * fecho (TP Stop / stop loss / rompimento / saída perto da barreira).
 * A limpeza do histórico apaga as operações e o diário, com confirmação
 * em dois passos no botão (sem `window.confirm`).
 */

import type { TradeRow } from "@/hooks/use-victoria-bot";

export const TRADES_STORAGE_KEY = "victoria-trades";
export const TRADES_MAX_ENTRIES = 200;

type StorageLike = {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem?: (k: string) => void;
};

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadTrades(storage?: StorageLike): TradeRow[] {
  try {
    const store = storage ?? defaultStorage();
    const raw = store?.getItem(TRADES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TradeRow[];
    return Array.isArray(parsed) ? parsed.slice(0, TRADES_MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

export function saveTrades(trades: TradeRow[], storage?: StorageLike): void {
  try {
    const store = storage ?? defaultStorage();
    store?.setItem(TRADES_STORAGE_KEY, JSON.stringify(trades.slice(0, TRADES_MAX_ENTRIES)));
  } catch {
    /* armazenamento indisponível */
  }
}

export function clearTrades(storage?: StorageLike): void {
  try {
    const store = storage ?? defaultStorage();
    if (store?.removeItem) store.removeItem(TRADES_STORAGE_KEY);
    else store?.setItem(TRADES_STORAGE_KEY, "[]");
  } catch {
    /* armazenamento indisponível */
  }
}

export interface TradesSummary {
  /** Operações fechadas (WIN + LOSS). */
  total: number;
  closed: number;
  wins: number;
  losses: number;
  winRate: number;
  /** Soma do P/L das fechadas (4 casas, como o hook). */
  totalPnl: number;
  open: number;
}

/** Cards do topo (vitórias/derrotas/taxa de acerto) a partir do histórico. */
export function summarizeTrades(trades: TradeRow[]): TradesSummary {
  const closed = trades.filter((t) => t.status !== "OPEN");
  const wins = closed.filter((t) => t.status === "WIN").length;
  const losses = closed.length - wins;
  const totalPnl = Math.round(closed.reduce((a, t) => a + (t.pnl ?? 0), 0) * 10000) / 10000;
  return {
    total: closed.length,
    closed: closed.length,
    wins,
    losses,
    winRate: closed.length ? (wins / closed.length) * 100 : 0,
    totalPnl,
    open: trades.length - closed.length,
  };
}
