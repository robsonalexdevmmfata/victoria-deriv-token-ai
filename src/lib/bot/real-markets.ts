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
  { code: "cryADAUSD", name: "ADA/USD", kind: "crypto" },
  { code: "crySOLUSD", name: "SOL/USD", kind: "crypto" },
];

export function realMarketName(code: string): string {
  return REAL_MARKETS.find((m) => m.code === code)?.name ?? code;
}

export function isRealMarketCode(code: string): boolean {
  return REAL_MARKETS.some((m) => m.code === code);
}
