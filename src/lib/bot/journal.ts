/**
 * journal.ts — Diário de operações (inteligência simples, sem backend).
 *
 * Regista cada operação (só no navegador, localStorage): indicadores no
 * momento da entrada, pontuação do sinal, decisão da Groq, evolução do
 * contrato, melhor lucro alcançado, resultado final e motivo do fecho.
 * O relatório mostra que condições de mercado produziram melhores
 * resultados — NÃO altera automaticamente parâmetros de risco com base
 * em poucas operações (isso seria sobre-ajuste).
 */

import type { CloseReason } from "./guardian";

export interface JournalEntry {
  id: number;
  at: number;
  symbol: string;
  mode: string;
  direction: string;
  stake: number;
  score: number | null;
  classification: string | null;
  aiDecision: string | null;
  aiConfidence: number | null;
  aiReason: string | null;
  peakProfit: number;
  pnl: number | null;
  status: "OPEN" | "WIN" | "LOSS";
  closeReason: CloseReason | null;
}

export const JOURNAL_STORAGE_KEY = "victoria-journal";
export const JOURNAL_MAX_ENTRIES = 200;

export function loadJournal(storage?: { getItem: (k: string) => string | null }): JournalEntry[] {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = store?.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as JournalEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, JOURNAL_MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

export function saveJournal(
  entries: JournalEntry[],
  storage?: { setItem: (k: string, v: string) => void },
): void {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries.slice(0, JOURNAL_MAX_ENTRIES)));
  } catch {
    /* armazenamento indisponível */
  }
}

export interface JournalSummaryRow {
  key: string;
  trades: number;
  wins: number;
  winRate: number;
  avgPnl: number;
}

export interface JournalSummary {
  total: number;
  closed: number;
  wins: number;
  winRate: number;
  /** P/L TOTAL das fechadas (soma) — não confundir com a média por operação. */
  totalPnl: number;
  avgPnl: number;
  avgPeakProfit: number;
  /** Por classificação de mercado (só fechadas). */
  byClassification: JournalSummaryRow[];
  /** Por direção (só fechadas). */
  byDirection: JournalSummaryRow[];
  /** Por faixa de pontuação (só fechadas). */
  byScoreBand: JournalSummaryRow[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function summarizeGroup(entries: JournalEntry[], keyFn: (e: JournalEntry) => string): JournalSummaryRow[] {
  const groups = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    if (e.status === "OPEN") continue;
    const k = keyFn(e);
    const list = groups.get(k) ?? [];
    list.push(e);
    groups.set(k, list);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const wins = list.filter((e) => e.status === "WIN").length;
      return {
        key,
        trades: list.length,
        wins,
        winRate: list.length ? Math.round((wins / list.length) * 100) : 0,
        avgPnl: round2(list.reduce((a, e) => a + (e.pnl ?? 0), 0) / list.length),
      };
    })
    .sort((a, b) => b.trades - a.trades);
}

/** Relatório simples: que condições produziram melhores resultados. */
export function summarizeJournal(entries: JournalEntry[]): JournalSummary {
  const closed = entries.filter((e) => e.status !== "OPEN");
  const wins = closed.filter((e) => e.status === "WIN").length;
  // Total e média usam a MESMA soma — o total é a soma das fechadas, a
  // média é o total / nº de fechadas. Antes o resumo só expunha a média,
  // e o painel não mostrava o total — o valor lido como "P/L do diário"
  // era a média por operação, não o total.
  const totalPnl = closed.reduce((a, e) => a + (e.pnl ?? 0), 0);
  return {
    total: entries.length,
    closed: closed.length,
    wins,
    winRate: closed.length ? Math.round((wins / closed.length) * 100) : 0,
    totalPnl: Math.round(totalPnl * 10000) / 10000,
    avgPnl: closed.length ? round2(totalPnl / closed.length) : 0,
    avgPeakProfit: entries.length
      ? round2(entries.reduce((a, e) => a + e.peakProfit, 0) / entries.length)
      : 0,
    byClassification: summarizeGroup(entries, (e) => e.classification ?? "sem classificação"),
    byDirection: summarizeGroup(entries, (e) => e.direction),
    byScoreBand: summarizeGroup(entries, (e) =>
      e.score == null ? "sem pontuação" : e.score >= 90 ? "90–99" : e.score >= 80 ? "80–89" : e.score >= 70 ? "70–79" : "< 70",
    ),
  };
}
