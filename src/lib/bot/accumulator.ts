/**
 * accumulator.ts — Lógica pura do modo Acumulador (ACCU).
 *
 * Dois compromissos deste módulo:
 *
 * 1. ESCOPO ÚNICO DE ANÁLISE — a Victoria IA analisa SÓ o símbolo do
 *    Acumulador selecionado (ex.: R_100). Não há varredura de vários
 *    Volatility: o socket só subscreve esse símbolo, a estratégia só lê os
 *    ticks dele e o veredito da IA só recebe esses ticks. `analysisScopeForMode`
 *    é a fonte única dessa regra — qualquer modo devolve sempre um só símbolo.
 *
 * 2. FAIXA DO ACUMULADOR — na Deriv o ACCU ganha enquanto o preço fica
 *    dentro da faixa [entrada × (1 − growthRate), entrada × (1 + growthRate)]
 *    e perde TODO o stake se a faixa romper. O valor acumulado cresce
 *    `growthRate` por tick dentro da faixa. As barreiras e o progresso até
 *    ao take profit são calculados aqui, sem tocar na rede.
 */

import type { ContractMode } from "./contracts";

/** Símbolos que o bot/IA analisam num dado modo de contrato: sempre um só. */
export interface AnalysisScope {
  /** Símbolos subscritos e analisados (sempre 1). */
  symbols: string[];
  /** Texto curto para o painel ("Só R_100"). */
  label: string;
}

/**
 * Escopo de análise por modo. Em TODOS os modos o bot analisa um único
 * símbolo — o selecionado no painel de mercado. No Acumulador isto é uma
 * regra explícita a pedido do utilizador: a IA analisa só o símbolo do
 * acumulador e nunca os outros Volatility (R_10, R_25, R_50, R_75, …).
 */
export function analysisScopeForMode(mode: ContractMode, symbol: string): AnalysisScope {
  return {
    symbols: [symbol],
    label: mode === "accumulator" ? `Só ${symbol} — a IA não analisa outros Volatility` : symbol,
  };
}

/** Barreiras da faixa do Acumulador a partir do preço de entrada. */
export interface AccumulatorBarriers {
  /** Preço de entrada (spot) do contrato. */
  entry: number;
  /** Barreira inferior: entrada × (1 − growthRate). */
  low: number;
  /** Barreira superior: entrada × (1 + growthRate). */
  high: number;
  /** Meia-largura da faixa em preço (entrada × growthRate). */
  halfRange: number;
}

export function accumulatorBarriers(entrySpot: number, growthRate: number): AccumulatorBarriers {
  const g = Math.min(0.05, Math.max(0.01, growthRate));
  const halfRange = entrySpot * g;
  return { entry: entrySpot, low: entrySpot - halfRange, high: entrySpot + halfRange, halfRange };
}

/** Nº de ticks recebidos desde a abertura da ordem (epoch em segundos). */
export function accumulatorTicksElapsed(
  ticks: { epoch: number }[],
  openedAtMs: number,
): number {
  let n = 0;
  for (const t of ticks) if (t.epoch * 1000 >= openedAtMs) n++;
  return n;
}

export interface AccumulatorProgress {
  /** Barreiras da faixa. */
  barriers: AccumulatorBarriers;
  /** Crescimento acumulado do valor do contrato, em % do stake. */
  growthPct: number;
  /** Valor atual estimado do contrato (stake + lucro ao vivo). */
  currentValue: number;
  /** Progresso até ao take profit (0–1; >1 = acima do alvo). */
  progressToTp: number;
  /** Distância do preço atual à barreira mais próxima, em % da meia-faixa. */
  distanceToBarrierPct: number;
  /** Qual a barreira mais próxima. */
  nearestBarrier: "low" | "high";
  /** true quando o preço está a menos de 25% da meia-faixa de romper. */
  atRisk: boolean;
  /** true quando o preço já saiu da faixa (o contrato perde o stake). */
  breached: boolean;
}

/**
 * Progresso da ordem aberta do Acumulador: crescimento, distância à
 * barreira e caminho até ao take profit. `pnl` é o lucro/prejuízo ao vivo
 * da Deriv (`proposal_open_contract`); quando ainda não há P/L, usa-se o
 * crescimento teórico (stake × growthRate^tick) só como indicação.
 */
export function accumulatorProgress(args: {
  entrySpot: number;
  stake: number;
  growthRate: number;
  takeProfit: number;
  currentQuote: number;
  pnl: number | null;
  ticksElapsed: number;
}): AccumulatorProgress {
  const barriers = accumulatorBarriers(args.entrySpot, args.growthRate);
  const profit = args.pnl ?? args.stake * (Math.pow(1 + args.growthRate, args.ticksElapsed) - 1);
  const currentValue = args.stake + profit;
  const growthPct = args.stake > 0 ? (profit / args.stake) * 100 : 0;
  const progressToTp = args.takeProfit > 0 ? Math.max(0, profit / args.takeProfit) : 0;
  const distLow = args.currentQuote - barriers.low;
  const distHigh = barriers.high - args.currentQuote;
  const nearestBarrier = distLow <= distHigh ? ("low" as const) : ("high" as const);
  const nearestDist = Math.min(distLow, distHigh);
  const distanceToBarrierPct =
    barriers.halfRange > 0 ? Math.max(0, (nearestDist / barriers.halfRange) * 100) : 0;
  return {
    barriers,
    growthPct,
    currentValue,
    progressToTp,
    distanceToBarrierPct,
    nearestBarrier,
    atRisk: nearestDist >= 0 && distanceToBarrierPct < 25,
    breached: nearestDist < 0,
  };
}
