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
 * 2. BARREIRA REAL DO ACUMULADOR — a barreira NÃO é entrada ± growthRate
 *    (o modelo antigo, errado: a 3% no R_100 desenhava ±14,4 pontos). A
 *    barreira é um limite por tick, em % do preço, que MUDA POR SÍMBOLO e
 *    por taxa de crescimento — medido nos prints do DTrader oficial
 *    (08/12/2026):
 *
 *    Volatility 100 (1s) Index (1HZ100V), preço ~2.341:
 *      1% → ±0,04331% · 2% → ±0,04048% · 3% → ±0,03797% ·
 *      4% → ±0,03537% · 5% → ±0,03391%
 *    Volatility 10 (1s) Index (1HZ10V):
 *      1% → ±0,00433% · 2% → ±0,00405% · 3% → ±0,00380% ·
 *      4% → ±0,00361% · 5% → ±0,00344%
 *    Duração máxima (igual nos dois índices): 250 / 125 / 85 / 65 / 50 ticks.
 *
 *    Os % são relativos e valem para qualquer preço de entrada: a faixa em
 *    pontos é SEMPRE barreira% × preço de entrada real do símbolo em uso
 *    (ex.: 3% no 1HZ100V a 2.341 → ±0,889 pontos; 3% no 1HZ10V a ~650 →
 *    ±0,025 pontos). Nunca se fixam os valores em pontos de um símbolo.
 *
 *    Símbolos sem medição (ex.: R_100, R_75, …) NÃO têm tabela: a função
 *    devolve null e o painel avisa — nunca se inventa uma barreira. A fonte
 *    autoritária ao vivo é a Deriv: `proposal_open_contract` traz
 *    `high_barrier`/`low_barrier` do contrato aberto, e a `proposal` traz
 *    `contract_details.maximum_ticks` — quando chegam, substituem a tabela.
 *
 *    Padrão: crescimento 1% (barreira ±0,04331% no 1HZ100V, ±0,00433% no
 *    1HZ10V, duração máx 250 ticks), TP Stop US$ 0,21. A 1% a ordem precisa
 *    de ~20 ticks para chegar a US$ 0,21 (contra ~7 a 3% e ~4 a 5%) — a
 *    exposição é maior, por isso a entrada a 1% é a mais exigente: só com
 *    ticks bem calmos (ver `accuEntryCalmCheck`). As outras taxas
 *    (2%, 3%, 4%, 5%) continuam disponíveis.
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

/** Taxa de crescimento padrão do Acumulador: 1% por tick. */
export const DEFAULT_ACCU_GROWTH_RATE = 0.01;

/** Duração máxima do contrato em ticks, por taxa de crescimento 1–5%. */
export const ACCU_MAX_TICKS_BY_GROWTH: readonly [number, number, number, number, number] = [
  250, 125, 85, 65, 50,
];

/**
 * Barreira real (% do preço, por tick) medida no DTrader oficial, por
 * símbolo e por taxa de crescimento 1–5% (índice 0 = 1%, …, 4 = 5%).
 * Só os símbolos medidos estão aqui — nenhum valor é inventado para os
 * outros (R_100, R_75, R_50, R_25, R_10, 1HZ25V, 1HZ50V, 1HZ75V).
 */
export const ACCU_BARRIER_PCT_BY_SYMBOL: Record<string, readonly [number, number, number, number, number]> = {
  /** Volatility 100 (1s) Index — prints do DTrader, preço ~2.341, 08/12/2026. */
  "1HZ100V": [0.0004331, 0.0004048, 0.0003797, 0.0003537, 0.0003391],
  /** Volatility 10 (1s) Index — prints do DTrader, 08/12/2026. */
  "1HZ10V": [0.0000433, 0.0000405, 0.000038, 0.0000361, 0.0000344],
};

/** Símbolos com barreira medida (tabela conhecida). */
export function accuMeasuredSymbols(): string[] {
  return Object.keys(ACCU_BARRIER_PCT_BY_SYMBOL);
}

/** Arredonda a taxa de crescimento para a taxa suportada mais próxima (1–5%). */
export function snapAccuGrowthRate(growthRate: number): number {
  const pct = Math.min(5, Math.max(1, Math.round(growthRate * 100)));
  return pct / 100;
}

/** Especificação da barreira real de um símbolo e taxa de crescimento. */
export interface AccuBarrierSpec {
  /** Código do símbolo medido (ex.: "1HZ100V"). */
  symbol: string;
  /** Taxa de crescimento (1–5%). */
  growthRate: number;
  /** Barreira real em fração do preço (ex.: 0,0003797 = ±0,03797% a 3% no 1HZ100V). */
  barrierPct: number;
  /** Duração máxima do contrato em ticks. */
  maxTicks: number;
}

/**
 * Barreira real medida para um símbolo e taxa. Devolve null quando o
 * símbolo não tem medição — nesse caso a barreira real só vem da Deriv
 * ao vivo (`proposal_open_contract`).
 */
export function accumulatorBarrierSpec(symbol: string, growthRate: number): AccuBarrierSpec | null {
  const table = ACCU_BARRIER_PCT_BY_SYMBOL[symbol];
  if (!table) return null;
  const g = snapAccuGrowthRate(growthRate);
  const idx = Math.round(g * 100) - 1;
  return { symbol, growthRate: g, barrierPct: table[idx]!, maxTicks: ACCU_MAX_TICKS_BY_GROWTH[idx]! };
}

/** Origem da barreira usada: medida na tabela ou lida ao vivo na Deriv. */
export type AccuBarrierSource = "measured" | "live";

/** Barreiras da faixa do Acumulador a partir do preço de entrada. */
export interface AccumulatorBarriers {
  /** Preço de entrada (spot) do contrato. */
  entry: number;
  /** Barreira inferior: entrada − (barreira% × entrada), ou `low_barrier` da Deriv. */
  low: number;
  /** Barreira superior: entrada + (barreira% × entrada), ou `high_barrier` da Deriv. */
  high: number;
  /** Meia-largura da faixa em preço (barreira% × entrada). */
  halfRange: number;
  /** Barreira real em fração do preço (ex.: 0,0003797). */
  barrierPct: number;
  /** Duração máxima do contrato em ticks. */
  maxTicks: number;
  /** De onde veio a barreira: tabela medida ou Deriv ao vivo. */
  source: AccuBarrierSource;
  /** Símbolo a que a barreira se refere. */
  symbol: string;
}

/** Barreiras a partir de uma especificação medida (tabela por símbolo). */
export function accumulatorBarriersFromSpec(entrySpot: number, spec: AccuBarrierSpec): AccumulatorBarriers {
  const halfRange = entrySpot * spec.barrierPct;
  return {
    entry: entrySpot,
    low: entrySpot - halfRange,
    high: entrySpot + halfRange,
    halfRange,
    barrierPct: spec.barrierPct,
    maxTicks: spec.maxTicks,
    source: "measured",
    symbol: spec.symbol,
  };
}

/**
 * Barreiras ao vivo da Deriv (`proposal_open_contract`: `high_barrier` /
 * `low_barrier` do contrato aberto). É a fonte autoritária — quando
 * disponível, substitui sempre a tabela.
 */
export function accumulatorBarriersFromLive(args: {
  entrySpot: number;
  symbol: string;
  lowBarrier: number;
  highBarrier: number;
  maxTicks?: number | null | undefined;
  growthRate: number;
}): AccumulatorBarriers {
  const halfRange = Math.max(0, (args.highBarrier - args.lowBarrier) / 2);
  const mid = (args.highBarrier + args.lowBarrier) / 2;
  const barrierPct = mid > 0 ? halfRange / mid : 0;
  const spec = accumulatorBarrierSpec(args.symbol, args.growthRate);
  return {
    entry: args.entrySpot,
    low: args.lowBarrier,
    high: args.highBarrier,
    halfRange,
    barrierPct,
    maxTicks: args.maxTicks ?? spec?.maxTicks ?? 0,
    source: "live",
    symbol: args.symbol,
  };
}

/**
 * Barreiras da faixa do Acumulador para um símbolo e taxa. Devolve null
 * quando o símbolo não tem barreira medida — a barreira real desse
 * símbolo só é conhecida ao vivo, na resposta da Deriv.
 */
export function accumulatorBarriers(
  entrySpot: number,
  growthRate: number,
  symbol: string,
): AccumulatorBarriers | null {
  const spec = accumulatorBarrierSpec(symbol, growthRate);
  return spec ? accumulatorBarriersFromSpec(entrySpot, spec) : null;
}

/**
 * Resolve as barreiras a usar: ao vivo primeiro (Deriv), depois a tabela
 * medida do símbolo, e null quando nenhuma das duas existe.
 */
export function resolveAccumulatorBarriers(args: {
  entrySpot: number;
  growthRate: number;
  symbol: string;
  liveBarriers?: { low: number; high: number } | null | undefined;
  liveMaxTicks?: number | null | undefined;
}): AccumulatorBarriers | null {
  if (args.liveBarriers != null) {
    return accumulatorBarriersFromLive({
      entrySpot: args.entrySpot,
      symbol: args.symbol,
      lowBarrier: args.liveBarriers.low,
      highBarrier: args.liveBarriers.high,
      maxTicks: args.liveMaxTicks,
      growthRate: args.growthRate,
    });
  }
  return accumulatorBarriers(args.entrySpot, args.growthRate, args.symbol);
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

/**
 * Nº de ticks que a ordem precisa para chegar ao TP Stop, com o valor a
 * crescer `growthRate` por tick: stake × (1+g)^n ≥ stake + takeProfit.
 * A 1% e TP US$ 0,21 (stake US$ 1) são ~20 ticks; a 3% são ~7; a 5% ~4.
 * É a exposição da ordem — quanto maior, mais exigente tem de ser a
 * entrada (ver `accuEntryCalmCheck`).
 */
export function accuTicksToTp(args: { growthRate: number; stake: number; takeProfit: number }): number {
  if (args.stake <= 0 || args.takeProfit <= 0 || args.growthRate <= 0) return 0;
  return Math.ceil(Math.log(1 + args.takeProfit / args.stake) / Math.log(1 + args.growthRate));
}

export interface AccuCalmCheck {
  /** false quando o símbolo não tem barreira medida (não se avalia). */
  known: boolean;
  /** true quando os ticks estão calmos o suficiente para entrar. */
  calm: boolean;
  /** Barreira real em fração do preço (null sem medição). */
  barrierPct: number | null;
  /** Movimento médio por tick nos últimos 20 ticks, em % do preço. */
  avgTickMovePct: number;
  /** Maior movimento de um tick nos últimos 20 ticks, em % do preço. */
  maxTickMovePct: number;
  /** Movimento médio por tick como fração da barreira (0,25 = 25%). */
  tickStress: number | null;
  /** Limite de stress aplicado (mais exigente a 1%, pela exposição longa). */
  stressLimit: number;
  /** Ticks estimados até ao TP Stop. */
  ticksToTp: number;
  /** Motivo em linguagem simples (para o log de decisões). */
  reason: string;
}

/**
 * Entrada conservadora do Acumulador: só entrar com ticks bem calmos.
 *
 * A barreira do ACCU é um limite POR TICK — um único tick que ande mais
 * que a barreira mata a ordem. Por isso o que importa não é só a faixa
 * de 20 ticks ser estreita, é o movimento médio por tick ser pequeno
 * comparado com a barreira: `tickStress = movimento médio / barreira`.
 *
 * Calibração (primeira, a validar ao vivo): entrar só com tickStress
 * abaixo de 0,25 a 1% (~20 ticks até ao TP) e de 0,30 nas outras taxas.
 * A lógica: com movimentos por tick ~normais, um stress de 0,25–0,30
 * põe o rompimento por tick em ~0,5–1% e a sobrevivência até ao TP
 * acima de ~90% — contra ~73% observados ao vivo no R_100 a 3% sem
 * este filtro (30 ordens, 00:09–00:24 de 08/12/2026). Sem barreira
 * medida para o símbolo (ex.: R_100), não se avalia — a entrada segue
 * só as regras antigas (faixa < 0,35% + volatilidade a acalmar).
 */
export function accuEntryCalmCheck(args: {
  prices: number[];
  symbol: string;
  growthRate: number;
  stake: number;
  takeProfit: number;
}): AccuCalmCheck {
  const ticksToTp = accuTicksToTp({ growthRate: args.growthRate, stake: args.stake, takeProfit: args.takeProfit });
  const spec = accumulatorBarrierSpec(args.symbol, args.growthRate);
  const recent = args.prices.slice(-20);
  const mean = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
  let moveSum = 0;
  let maxMove = 0;
  let n = 0;
  for (let i = 1; i < recent.length; i++) {
    const m = Math.abs(recent[i]! - recent[i - 1]!);
    moveSum += m;
    maxMove = Math.max(maxMove, m);
    n++;
  }
  const avgTickMovePct = mean > 0 && n > 0 ? moveSum / n / Math.abs(mean) : 0;
  const maxTickMovePct = mean > 0 ? maxMove / Math.abs(mean) : 0;
  if (!spec) {
    return {
      known: false,
      calm: true,
      barrierPct: null,
      avgTickMovePct,
      maxTickMovePct,
      tickStress: null,
      stressLimit: 0,
      ticksToTp,
      reason: `Sem barreira medida para ${args.symbol} — entrada sem filtro de ticks calmos`,
    };
  }
  // Exposição longa (1%, ~20 ticks até ao TP) = limite mais exigente.
  const stressLimit = ticksToTp >= 15 ? 0.25 : 0.3;
  const tickStress = spec.barrierPct > 0 ? avgTickMovePct / spec.barrierPct : Infinity;
  const calm = tickStress < stressLimit;
  return {
    known: true,
    calm,
    barrierPct: spec.barrierPct,
    avgTickMovePct,
    maxTickMovePct,
    tickStress,
    stressLimit,
    ticksToTp,
    reason: calm
      ? `Ticks calmos: movimento médio ${(tickStress * 100).toFixed(0)}% da barreira (±${(spec.barrierPct * 100).toFixed(5)}% a ${(spec.growthRate * 100).toFixed(0)}%, ~${ticksToTp} ticks até ao TP)`
      : `Ticks agitados: movimento médio ${(tickStress * 100).toFixed(0)}% da barreira (limite ${(stressLimit * 100).toFixed(0)}% a ${(spec.growthRate * 100).toFixed(0)}%) — sem entrada de Acumulador`,
  };
}

/**
 * Saída antecipada do Acumulador por aproximação da barreira ("sair mais
 * cedo"): dentro da faixa o lucro do ACCU só cresce — ele só cai quando a
 * faixa rompe, e aí perde-se o stake inteiro. Por isso, quando o lucro já
 * passou de metade do TP Stop mas o preço está a menos de 25% da
 * meia-faixa REAL de uma barreira (zona de risco do `accumulatorProgress`),
 * vende-se o lucro parcial em vez de esperar pelo TP Stop ou pelo
 * rompimento. É a segunda camada do fecho rápido, a seguir ao TP Stop
 * (0,21 por padrão): o TP fecha no alvo, esta regra fecha antes quando o
 * preço encosta na barreira com lucro parcial.
 *
 * A distância é medida contra a barreira REAL (tabela por símbolo ou
 * `high/low_barrier` ao vivo da Deriv). Sem barreira conhecida para o
 * símbolo, a regra não dispara — não se vende com base numa barreira
 * inventada; o TP Stop continua a funcionar.
 *
 * Não muda a calibragem de entrada (faixa até 0,35%, teto 0,40%) nem o
 * fallback do sinal local — só decide a saída da ordem já aberta.
 */
export const ACCU_EARLY_EXIT_MIN_TP_FRACTION = 0.5;
export const ACCU_EARLY_EXIT_BARRIER_ZONE_PCT = 25;

export function shouldExitAccuEarly(args: {
  entrySpot: number;
  growthRate: number;
  symbol: string;
  takeProfit: number;
  currentQuote: number;
  pnl: number;
  liveBarriers?: { low: number; high: number } | null | undefined;
  liveMaxTicks?: number | null | undefined;
}): boolean {
  if (args.takeProfit <= 0 || args.pnl < args.takeProfit * ACCU_EARLY_EXIT_MIN_TP_FRACTION) return false;
  const progress = accumulatorProgress({
    entrySpot: args.entrySpot,
    stake: 1,
    growthRate: args.growthRate,
    symbol: args.symbol,
    takeProfit: args.takeProfit,
    currentQuote: args.currentQuote,
    pnl: args.pnl,
    ticksElapsed: 0,
    liveBarriers: args.liveBarriers,
    liveMaxTicks: args.liveMaxTicks,
  });
  return progress.barrierKnown && !progress.breached && progress.atRisk;
}

export interface AccumulatorProgress {
  /** Barreiras da faixa (null quando o símbolo não tem barreira conhecida). */
  barriers: AccumulatorBarriers | null;
  /** false quando não há barreira conhecida para o símbolo. */
  barrierKnown: boolean;
  /** Crescimento acumulado do valor do contrato, em % do stake. */
  growthPct: number;
  /** Valor atual estimado do contrato (stake + lucro ao vivo). */
  currentValue: number;
  /** Progresso até ao take profit (0–1; >1 = acima do alvo). */
  progressToTp: number;
  /** Distância do preço atual à barreira mais próxima, em % da meia-faixa REAL (null sem barreira). */
  distanceToBarrierPct: number | null;
  /** Qual a barreira mais próxima. */
  nearestBarrier: "low" | "high";
  /** true quando o preço está a menos de 25% da meia-faixa REAL de romper. */
  atRisk: boolean;
  /** true quando o preço já saiu da faixa REAL (o contrato perde o stake). */
  breached: boolean;
}

/**
 * Progresso da ordem aberta do Acumulador: crescimento, distância à
 * barreira REAL e caminho até ao take profit. `pnl` é o lucro/prejuízo ao vivo
 * da Deriv (`proposal_open_contract`); quando ainda não há P/L, usa-se o
 * crescimento teórico (stake × growthRate^tick) só como indicação.
 * Sem barreira conhecida para o símbolo, `barrierKnown` é false e a
 * distância/risco/rompimento ficam neutros — o progresso até ao TP continua
 * válido.
 */
export function accumulatorProgress(args: {
  entrySpot: number;
  stake: number;
  growthRate: number;
  symbol: string;
  takeProfit: number;
  currentQuote: number;
  pnl: number | null;
  ticksElapsed: number;
  liveBarriers?: { low: number; high: number } | null | undefined;
  liveMaxTicks?: number | null | undefined;
}): AccumulatorProgress {
  const barriers = resolveAccumulatorBarriers({
    entrySpot: args.entrySpot,
    growthRate: args.growthRate,
    symbol: args.symbol,
    liveBarriers: args.liveBarriers,
    liveMaxTicks: args.liveMaxTicks,
  });
  const profit = args.pnl ?? args.stake * (Math.pow(1 + args.growthRate, args.ticksElapsed) - 1);
  const currentValue = args.stake + profit;
  const growthPct = args.stake > 0 ? (profit / args.stake) * 100 : 0;
  const progressToTp = args.takeProfit > 0 ? Math.max(0, profit / args.takeProfit) : 0;
  if (barriers == null) {
    return {
      barriers: null,
      barrierKnown: false,
      growthPct,
      currentValue,
      progressToTp,
      distanceToBarrierPct: null,
      nearestBarrier: "high",
      atRisk: false,
      breached: false,
    };
  }
  const distLow = args.currentQuote - barriers.low;
  const distHigh = barriers.high - args.currentQuote;
  const nearestBarrier = distLow <= distHigh ? ("low" as const) : ("high" as const);
  const nearestDist = Math.min(distLow, distHigh);
  const distanceToBarrierPct =
    barriers.halfRange > 0 ? Math.max(0, (nearestDist / barriers.halfRange) * 100) : 0;
  return {
    barriers,
    barrierKnown: true,
    growthPct,
    currentValue,
    progressToTp,
    distanceToBarrierPct,
    nearestBarrier,
    atRisk: nearestDist >= 0 && distanceToBarrierPct < ACCU_EARLY_EXIT_BARRIER_ZONE_PCT,
    breached: nearestDist < 0,
  };
}

/**
 * Regra do utilizador: o bot só vende um Acumulador com lucro positivo.
 * Com P/L negativo ou zero espera — nunca vende em loss.
 */
export function accuSellAllowed(profit: number): boolean {
  return profit > 0;
}

/**
 * Entrada só num tick NOVO: depois de uma ordem fechar, a próxima só abre
 * quando chega um tick com epoch posterior ao último tick visto no fecho.
 */
export function isFreshTickForEntry(latestEpoch: number | null, lastCloseEpoch: number | null): boolean {
  if (latestEpoch == null) return false;
  if (lastCloseEpoch == null) return true;
  return latestEpoch > lastCloseEpoch;
}
