import type { ContractType } from "@/lib/deriv/types";
import type { ContractMode } from "./contracts";
import { accuEntryCalmCheck, DEFAULT_ACCU_GROWTH_RATE } from "./accumulator";
import { lastDigit } from "./digits";

export type StrategyId = "bollinger" | "even_odd" | "momentum" | "accumulator" | "ai";

export const STRATEGIES: { id: StrategyId; name: string; description: string }[] = [
  {
    id: "bollinger",
    name: "Reversão à Média (Rompimento de Bollinger)",
    description:
      "Quando o preço fecha fora das bandas (2σ), aposta no regresso à média — só com confirmação na janela longa (30 ticks) e sem tendência forte. RISE/FALL · ticks.",
  },
  {
    id: "even_odd",
    name: "Frequência de Dígitos Pares/Ímpares",
    description: "Segue o lado (par ou ímpar) dominante nos últimos dígitos. DÍGITO · 1 tick.",
  },
  {
    id: "momentum",
    name: "Tendência / Momentum (Ticks Consecutivos)",
    description:
      "Após 3+ ticks seguidos na mesma direção, segue a tendência — só com confirmação na janela longa e fora de mercado lateral. RISE/FALL · ticks.",
  },
  {
    id: "accumulator",
    name: "Faixa Estreita (Acumulador)",
    description:
      "Entra quando o preço está parado numa faixa estreita e a volatilidade está estável ou a acalmar — ideal para o ACCU crescer tick a tick.",
  },
  {
    id: "ai",
    name: "Entrada Imediata (sem análise)",
    description:
      "No Multiplicador o bot abre MULTUP logo que não há posição aberta — sem pontuação, sem IA na entrada, sem esperar sinal. A IA só acompanha a posição aberta. MULTIPLICADOR · sem vencimento.",
  },
];

/**
 * Estratégias compatíveis com cada modo de contrato. Cada modo tem a sua
 * própria lógica de sinal — sem vazamento entre modos: o Multiplicador abre
 * de imediato (sem análise), o Acumulador só usa faixa de preço, o Dígito só usa dígitos.
 */
export const STRATEGIES_BY_MODE: Record<ContractMode, StrategyId[]> = {
  rise_fall: ["bollinger", "momentum"],
  digit: ["even_odd"],
  accumulator: ["accumulator"],
  multiplier: ["ai"],
};

export interface Signal {
  contractType: ContractType | null;
  /** 0–99 score from the statistical filter. */
  confidence: number;
  reason: string;
  /** Duração em ticks (0 = sem vencimento: ACCU e MULT). */
  duration: number;
}

export interface PricePoint {
  quote: number;
  pipSize: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const none = (reason: string, duration = 5): Signal => ({ contractType: null, confidence: 0, reason, duration });

export function bollinger(prices: number[], duration = 5): Signal {
  if (prices.length < 10) return none("A recolher ticks…", duration);
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const variance = prices.reduce((a, b) => a + (b - mean) ** 2, 0) / prices.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return none("Mercado sem variação", duration);
  const last = prices[prices.length - 1]!;
  const z = (last - mean) / sd;
  // z = 2 → 75%, z = 3 → 99% (capped)
  const confidence = Math.round(clamp(25 + Math.abs(z) * 25, 0, 99));
  if (z >= 2)
    return { contractType: "PUT", confidence, reason: `Acima da banda superior (z=${z.toFixed(2)})`, duration };
  if (z <= -2)
    return { contractType: "CALL", confidence, reason: `Abaixo da banda inferior (z=${z.toFixed(2)})`, duration };
  return { contractType: null, confidence, reason: `Dentro das bandas (z=${z.toFixed(2)})`, duration };
}

export function evenOdd(points: PricePoint[]): Signal {
  if (points.length < 10) return none("A recolher ticks…", 1);
  const digits = points.map((p) => lastDigit(p.quote, p.pipSize));
  const even = digits.filter((d) => d % 2 === 0).length;
  const evenShare = (even / digits.length) * 100;
  const dominantEven = evenShare >= 50;
  const confidence = Math.round(clamp(dominantEven ? evenShare : 100 - evenShare, 0, 99));
  return {
    contractType: dominantEven ? "DIGITEVEN" : "DIGITODD",
    confidence,
    reason: `${dominantEven ? "Pares" : "Ímpares"} em ${confidence}% dos últimos ${digits.length} dígitos`,
    duration: 1,
  };
}

export function momentum(prices: number[], duration = 5): Signal {
  if (prices.length < 5) return none("A recolher ticks…", duration);
  let streak = 0;
  let dir = 0;
  for (let i = prices.length - 1; i > 0; i--) {
    const d = Math.sign(prices[i]! - prices[i - 1]!);
    if (d === 0) break;
    if (dir === 0) dir = d;
    if (d !== dir) break;
    streak++;
  }
  let ups = 0;
  let moves = 0;
  for (let i = 1; i < prices.length; i++) {
    const d = Math.sign(prices[i]! - prices[i - 1]!);
    if (d !== 0) moves++;
    if (d > 0) ups++;
  }
  const upShare = moves ? ups / moves : 0.5;
  const agreement = dir > 0 ? upShare : 1 - upShare;
  const confidence = Math.round(clamp(agreement * 60 + (Math.min(streak, 8) / 8) * 40, 0, 99));
  if (streak < 3 || dir === 0) {
    return { contractType: null, confidence, reason: `Sequência de ${streak} tick(s) — insuficiente`, duration };
  }
  return {
    contractType: dir > 0 ? "CALL" : "PUT",
    confidence,
    reason: `${streak} ticks seguidos a ${dir > 0 ? "subir" : "descer"}`,
    duration,
  };
}

function avgAbsMove(prices: number[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 1; i < prices.length; i++) {
    sum += Math.abs(prices[i]! - prices[i - 1]!);
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Acumulador: entra só quando o preço está parado numa faixa estreita e a
 * volatilidade recente está estável ou a acalmar — é quando o ACCU tem mais
 * hipóteses de sobreviver tick a tick sem romper a faixa. Se a faixa alargar
 * ou a volatilidade subir muito, não entra (o ACCU perde todo o stake no rompimento).
 *
 * Calibração para o R_100 (Volatility 100, o mais volátil): faixas de 20 ticks
 * de 0,09%–0,28% são o comportamento normal, não "mercado a explodir" — por
 * isso "estreita" aqui é até 0,35% em 20 ticks, com teto de segurança a 0,40%.
 * Confiança calibrada (com volatilidade a acalmar): ~0,09% → ~86%,
 * ~0,20% → ~73%, ~0,30% → ~64%. No modo Agressivo (mín. 70%) entra até ~0,20%;
 * no Sniper (95%) continua exigente — só faixa muito estreita.
 *
 * Filtro de ticks calmos (símbolos com barreira medida: 1HZ100V, 1HZ10V):
 * a barreira do ACCU é um limite POR TICK, por isso a entrada exige também
 * que o movimento médio por tick seja pequeno comparado com a barreira
 * (`accuEntryCalmCheck`) — a 1% o limite é mais exigente (0,25 da barreira),
 * porque a ordem precisa de ~20 ticks até ao TP Stop e a exposição é maior.
 * Sem símbolo conhecido (ex.: R_100, sem medição), este filtro não se aplica
 * e a entrada segue só as regras da faixa — a barreira real desse símbolo só
 * é conhecida ao vivo, na resposta da Deriv.
 */
export function accumulator(
  points: PricePoint[],
  opts?: { symbol?: string; growthRate?: number; stake?: number; takeProfit?: number },
): Signal {
  if (points.length < 20) return none("A recolher ticks…", 0);
  const prices = points.map((p) => p.quote);
  const recent = prices.slice(-20);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const range = Math.max(...recent) - Math.min(...recent);
  const relRange = mean !== 0 ? range / Math.abs(mean) : 1;
  const mRecent = avgAbsMove(prices.slice(-10));
  const mOlder = avgAbsMove(prices.slice(-30, -10));
  const calming = mOlder > 0 ? mRecent / mOlder : 1;
  // Faixa estreita para o R_100 (< 0,35% em 20 ticks) e volatilidade estável
  // ou a acalmar (< 110% da anterior). Teto de segurança: nunca entrar com
  // faixa > 0,40% nem com a volatilidade a subir muito (calming > 1,3).
  const tight = relRange < 0.0035 && calming < 1.1;
  const confidence = Math.round(
    clamp(55 + (1 - Math.min(relRange / 0.0035, 1)) * 30 + (1 - Math.min(calming, 1)) * 15, 0, 99),
  );
  if (!tight) {
    return {
      contractType: null,
      confidence,
      reason:
        relRange >= 0.0035
          ? `Faixa larga (${(relRange * 100).toFixed(2)}% em 20 ticks) — sem entrada de Acumulador`
          : `Volatilidade a subir (movimento recente ${(calming * 100).toFixed(0)}% do anterior) — sem entrada de Acumulador`,
      duration: 0,
    };
  }
  // Ticks calmos: só com barreira medida para o símbolo. A 1% o limite é
  // mais exigente, porque a ordem fica ~20 ticks exposta até ao TP Stop.
  if (opts?.symbol) {
    const calm = accuEntryCalmCheck({
      prices,
      symbol: opts.symbol,
      growthRate: opts.growthRate ?? DEFAULT_ACCU_GROWTH_RATE,
      stake: opts.stake ?? 1,
      takeProfit: opts.takeProfit ?? 0.21,
    });
    if (calm.known && !calm.calm) {
      return { contractType: null, confidence, reason: calm.reason, duration: 0 };
    }
    return {
      contractType: "ACCU",
      confidence,
      reason: `Faixa estreita (${(relRange * 100).toFixed(3)}% em 20 ticks) e volatilidade ${calming < 1 ? "a acalmar" : "estável"} · ${calm.reason}`,
      duration: 0,
    };
  }
  return {
    contractType: "ACCU",
    confidence,
    reason: `Faixa estreita (${(relRange * 100).toFixed(3)}% em 20 ticks) e volatilidade ${calming < 1 ? "a acalmar" : "estável"}`,
    duration: 0,
  };
}

/** z-score do último preço face à média/desvio da série (0 sem variação). */
export function zScore(prices: number[]): number {
  if (prices.length < 2) return 0;
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const sd = Math.sqrt(prices.reduce((a, b) => a + (b - mean) ** 2, 0) / prices.length);
  if (sd === 0) return 0;
  return (prices[prices.length - 1]! - mean) / sd;
}

/** % de ticks a subir na série (0–1; 0.5 sem direção). */
export function upShareOf(prices: number[]): number {
  let ups = 0;
  let moves = 0;
  for (let i = 1; i < prices.length; i++) {
    const d = Math.sign(prices[i]! - prices[i - 1]!);
    if (d !== 0) moves++;
    if (d > 0) ups++;
  }
  return moves ? ups / moves : 0.5;
}

/**
 * Corre a estratégia selecionada. Cada estratégia usa o seu próprio
 * lookback — a janela de análise do utilizador (1–10 ticks) só manda em
 * Bollinger/Momentum, e nunca abaixo do mínimo de cada uma:
 * - Bollinger: janela curta (mín. 10) + confirmação na janela longa (30).
 * - Momentum: janela curta (mín. 5) + confirmação na janela longa (20).
 * - Dígito: janela curta (mín. 10 dígitos).
 * - Acumulador: lookback fixo de 30 ticks (faixa de preço) — a janela de
 *   análise é ignorada (antes, com janela 1–10, o Acumulador nunca entrava,
 *   porque precisa de 20+ pontos).
 * - IA: não há sinal por ticks — a entrada é imediata (ver use-victoria-bot).
 */
export function analyze(
  strategy: StrategyId,
  points: PricePoint[],
  window: number,
  tickDuration = 5,
  accuOpts?: { symbol?: string; growthRate?: number; stake?: number; takeProfit?: number },
): Signal {
  const prices = points.map((p) => p.quote);
  switch (strategy) {
    case "bollinger": {
      const short = bollinger(prices.slice(-Math.max(window, 10)), tickDuration);
      if (!short.contractType) return short;
      // Confirmação na janela longa: o desvio tem de existir também em 30 ticks.
      const longZ = zScore(prices.slice(-30));
      const above = short.contractType === "PUT"; // PUT = preço acima da banda
      const confirms = above ? longZ >= 1.5 : longZ <= -1.5;
      if (!confirms) {
        return {
          contractType: null,
          confidence: short.confidence,
          reason: `Sem confirmação na janela longa (z=${longZ.toFixed(2)})`,
          duration: short.duration,
        };
      }
      return { ...short, reason: `${short.reason} · confirmado na janela longa (z=${longZ.toFixed(2)})` };
    }
    case "even_odd":
      return evenOdd(points.slice(-Math.max(window, 10)));
    case "momentum": {
      const sig = momentum(prices.slice(-Math.max(window, 5)), tickDuration);
      if (!sig.contractType) return sig;
      // Confirmação na janela longa: a tendência tem de existir também em 20 ticks.
      const longUp = upShareOf(prices.slice(-20));
      const agrees = sig.contractType === "CALL" ? longUp >= 0.55 : longUp <= 0.45;
      if (!agrees) {
        return {
          contractType: null,
          confidence: sig.confidence,
          reason: `Janela longa não confirma a tendência (${Math.round(longUp * 100)}% a subir em 20 ticks)`,
          duration: sig.duration,
        };
      }
      return { ...sig, reason: `${sig.reason} · confirmado na janela longa` };
    }
    case "accumulator":
      return accumulator(points.slice(-30), accuOpts);
    case "ai":
      return {
        contractType: null,
        confidence: 0,
        reason: "Entrada imediata no Multiplicador — sem análise",
        duration: 0,
      };
  }
}

/** Only trade when the filter's confidence meets the user's minimum. */
export function passesFilter(signal: Signal, minConfidence: number): boolean {
  return signal.contractType !== null && signal.confidence >= minConfidence;
}

/** Nome da estratégia em pt-BR (nunca o id cru, ex.: "accumulator"). */
export function strategyLabel(id: StrategyId): string {
  return STRATEGIES.find((s) => s.id === id)?.name ?? id;
}

export function contractLabel(type: ContractType | string): string {
  switch (type) {
    case "CALL":
      return "RISE";
    case "PUT":
      return "FALL";
    case "DIGITEVEN":
      return "DÍGITO PAR";
    case "DIGITODD":
      return "DÍGITO ÍMPAR";
    case "ACCU":
      return "ACUMULADOR";
    case "MULTUP":
      return "MULTIPLICADOR UP";
    case "MULTDOWN":
      return "MULTIPLICADOR DOWN";
    default:
      return type;
  }
}
