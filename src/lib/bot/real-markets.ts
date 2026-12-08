/**
 * real-markets.ts — Mercados reais (não OTC) da Deriv para a seção de
 * análise (sem operação).
 *
 * Verificação dos códigos: a Deriv usa `frxEURUSD` (Forex) e `cryBTCUSD`
 * (cripto) no WebSocket público (`active_symbols`) — os códigos abaixo
 * seguem essa convenção documentada pela Deriv. O app confirma cada
 * código ao vivo, ao abrir a seção, pedindo `active_symbols` à Deriv: só
 * os códigos devolvidos pela Deriv aparecem como verificados; um código
 * ausente na resposta aparece como indisponível, nunca como operável.
 *
 * Troca feita a pedido (não existe na Deriv):
 * - ADA/USDT → ADA/USD (`cryADAUSD`): a Deriv lista Cardano contra USD
 *   (ADA/USD), não contra USDT. O par mostrado é ADA/USD.
 *
 * Removidos em 08/12/2026 (não listados pela Deriv no `active_symbols`
 * da API de opções): ADA/USD (`cryADAUSD`) e SOL/USD (`crySOLUSD`).
 * Existem como CFD no MT5, mas NÃO como subjacente de opções — a
 * verificação ao vivo (`active_symbols`) não os devolve, por isso o
 * painel marcava-os "não listado pela Deriv". Ficam só os 6 verificados.
 *
 * Nota: estes mercados NÃO são operados pelo bot — a seção é só análise
 * (gráficos, indicadores e IA). A operação aqui ainda não foi testada em
 * demo.
 */

export type RealMarketKind = "forex" | "crypto";

export interface RealMarket {
  /** Código Deriv no WebSocket público (ex.: `frxEURUSD`). */
  code: string;
  /** Nome de exibição. */
  name: string;
  kind: RealMarketKind;
}

export const REAL_MARKETS: RealMarket[] = [
  { code: "frxEURUSD", name: "EUR/USD", kind: "forex" },
  { code: "frxGBPUSD", name: "GBP/USD", kind: "forex" },
  { code: "frxUSDJPY", name: "USD/JPY", kind: "forex" },
  { code: "frxAUDUSD", name: "AUD/USD", kind: "forex" },
  { code: "cryBTCUSD", name: "BTC/USD", kind: "crypto" },
  { code: "cryETHUSD", name: "ETH/USD", kind: "crypto" },
];

export function realMarketName(code: string): string {
  return REAL_MARKETS.find((m) => m.code === code)?.name ?? formatRealMarketCode(code);
}

export function isRealMarketCode(code: string): boolean {
  return REAL_MARKETS.some((m) => m.code === code);
}

/**
 * Nome de exibição a partir do código Deriv (`frxEURUSD` → EUR/USD,
 * `cryBTCUSD` → BTC/USD). Serve para os candidatos vindos do
 * `active_symbols`, que não trazem nome — só o código.
 */
export function formatRealMarketCode(code: string): string {
  const m = /^(?:frx|cry)([A-Z]{3})([A-Z]{3})$/.exec(code);
  if (m) return `${m[1]}/${m[2]}`;
  return code;
}

/** Tipo de um código Deriv (`frx…` = forex, `cry…` = cripto). */
export function realMarketKindOf(code: string): RealMarketKind | null {
  if (code.startsWith("frx")) return "forex";
  if (code.startsWith("cry")) return "crypto";
  return null;
}

/** Lista de mercados não OTC a acompanhar (watchlist, no navegador). */
export const REAL_WATCHLIST_STORAGE_KEY = "victoria-real-watchlist";
export const REAL_WATCHLIST_MAX = 6;
export const REAL_WATCHLIST_DEFAULT = ["frxEURUSD", "cryBTCUSD"];

export function loadRealWatchlist(storage?: { getItem: (k: string) => string | null }): string[] {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = store?.getItem(REAL_WATCHLIST_STORAGE_KEY);
    if (!raw) return [...REAL_WATCHLIST_DEFAULT];
    const parsed = JSON.parse(raw) as string[];
    const list = Array.isArray(parsed) ? parsed.filter((c) => typeof c === "string") : [];
    return list.length ? list.slice(0, REAL_WATCHLIST_MAX) : [...REAL_WATCHLIST_DEFAULT];
  } catch {
    return [...REAL_WATCHLIST_DEFAULT];
  }
}

export function saveRealWatchlist(
  list: string[],
  storage?: { setItem: (k: string, v: string) => void },
): void {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(REAL_WATCHLIST_STORAGE_KEY, JSON.stringify(list.slice(0, REAL_WATCHLIST_MAX)));
  } catch {
    /* armazenamento indisponível */
  }
}
