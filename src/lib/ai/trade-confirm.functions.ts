import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import type { AiVerdict } from "@/lib/bot/ai";

const contract = z.enum(["CALL", "PUT", "DIGITEVEN", "DIGITODD", "ACCU", "MULTUP", "MULTDOWN"]);

const inputSchema = z.object({
  symbol: z.string().max(40),
  strategy: z.string().max(40),
  /** Modo de contrato selecionado no painel (opcional: chamadas antigas sem modo usam rise_fall). */
  mode: z.enum(["rise_fall", "digit", "accumulator", "multiplier"]).optional().default("rise_fall"),
  /** Contrato que será realmente comprado (ex.: CALL vira MULTUP no modo Multiplicador). */
  tradeType: contract.optional(),
  signal: z.object({
    contractType: contract,
    confidence: z.number(),
    reason: z.string().max(200),
    duration: z.number(),
  }),
  /** Configuração do contrato (TP/SL, multiplicador, growth rate). */
  contract: z
    .object({
      takeProfit: z.number().optional(),
      stopLoss: z.number().optional(),
      multiplier: z.number().optional(),
      growthRate: z.number().optional(),
    })
    .optional(),
  market: z.object({
    quotes: z.array(z.number()).max(100),
    ups: z.number(),
    downs: z.number(),
    lastDigits: z.array(z.number()).max(40),
    evenShare: z.number(),
    avgAbsMove: z.number(),
  }),
  recentResults: z
    .array(z.object({ type: z.string().max(20), result: z.enum(["WIN", "LOSS"]), pnl: z.number() }))
    .max(20),
  consecutiveLosses: z.number(),
});

export type ConfirmTradeInput = z.infer<typeof inputSchema>;

const verdictSchema = z.object({
  decision: z.enum(["CALL", "PUT", "DIGITEVEN", "DIGITODD", "ACCU", "MULTUP", "MULTDOWN", "SKIP"]),
  confidence: z.number(),
  reason: z.string(),
});

const SYSTEM = `És a Victoria IA, um filtro de risco para entradas de ticks na Deriv (índices sintéticos).
Recebes um sinal de uma estratégia estatística e os ticks mais recentes. A tua função é PROTEGER o saldo:
- Aprova (decision = o mesmo contractType do sinal) apenas quando os dados confirmam claramente o sinal.
- Caso contrário devolve decision = "SKIP". Na dúvida, SKIP. É melhor perder uma entrada do que perder dinheiro.
- Considera: tendência recente (ups/downs), volatilidade (avgAbsMove), distribuição de dígitos (evenShare, lastDigits),
  sequência de derrotas recentes (consecutiveLosses) e resultados anteriores do mesmo tipo de contrato.
- Para CALL/PUT a duração é em ticks; para DIGITEVEN/DIGITODD é 1 tick.
- Para ACCU (Acumulador): não há direção — o contrato ganha enquanto o preço fica dentro da faixa e perde TODO o
  stake se a faixa romper. Aprova só com volatilidade baixa e faixa estreita; com volatilidade alta, SKIP.
- Para MULTUP (Multiplicador): a direção é a do sinal; o contrato fecha no take profit/stop loss ou por
  venda antecipada. Considera que as perdas podem chegar rápido ao stop loss — com volatilidade extrema, SKIP.
- ACCU e MULT não têm vencimento (duration 0).
- confidence: 0–100, a tua certeza honesta. reason: uma frase curta em português de Portugal.`;

export const confirmTrade = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ data }): Promise<AiVerdict> => {
    const apiKey = process.env["GROQ_API_KEY"];
    if (!apiKey) return { decision: "SKIP", confidence: 0, reason: "Chave da Groq não configurada", failed: true };

    const { createGroq } = await import("@ai-sdk/groq");
    const { generateText, Output } = await import("ai");
    const groq = createGroq({ apiKey });

    try {
      const result = await generateText({
        model: groq("openai/gpt-oss-120b"),
        system: SYSTEM,
        prompt: JSON.stringify(data),
        output: Output.object({ schema: verdictSchema }),
        providerOptions: { groq: { reasoningEffort: "low", structuredOutputs: true, strictJsonSchema: true } },
        maxRetries: 0,
        // A stale verdict is useless on tick contracts: give up quickly and skip the entry.
        abortSignal: AbortSignal.timeout(8_000),
      });
      const v = result.output;
      return {
        decision: v.decision,
        confidence: Math.max(0, Math.min(100, Math.round(v.confidence))),
        reason: v.reason.slice(0, 240),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Groq confirmTrade failed:", msg);
      const reason = /429|rate limit/i.test(msg)
        ? "Limite de pedidos da Groq atingido — a aguardar"
        : /timeout|abort/i.test(msg)
          ? "A IA demorou demasiado — entrada ignorada"
          : "IA indisponível — entrada ignorada";
      return { decision: "SKIP", confidence: 0, reason, failed: true };
    }
  });

/**
 * decideTrade — a IA DECIDE a entrada no Multiplicador (não há sinal por
 * ticks neste modo). Recebe o contexto completo do mercado (ação recente
 * do preço, regime, volatilidade, PnL do dia, hora) e devolve MULTUP ou
 * SKIP, com confiança — nunca MULTDOWN, porque no Multiplicador o bot só
 * abre para cima. É chamada no máximo 1x a cada 15s (throttle no cliente)
 * para respeitar os limites da Groq.
 */
const decideInputSchema = z.object({
  symbol: z.string().max(40),
  mode: z.literal("multiplier"),
  market: z.object({
    quotes: z.array(z.number()).max(100),
    ups: z.number(),
    downs: z.number(),
    lastDigits: z.array(z.number()).max(40),
    evenShare: z.number(),
    avgAbsMove: z.number(),
  }),
  /** Pontuação do motor (0–99) e classificação — a evidência principal. */
  score: z.number(),
  classification: z.string().max(40),
  direction: z.enum(["up", "down"]).nullable(),
  breakdown: z
    .array(z.object({ label: z.string().max(40), points: z.number(), max: z.number(), detail: z.string().max(200) }))
    .max(10),
  indicators: z.object({
    ema9: z.number(),
    ema21: z.number(),
    rsi14: z.number(),
    atr14: z.number(),
    bollingerZ: z.number(),
    bollingerPosition: z.number(),
    momentum5: z.number(),
    momentum10: z.number(),
  }),
  regime: z.enum(["trend_up", "trend_down", "sideways"]),
  trendStrength: z.number(),
  volatility: z.enum(["normal", "high", "dead"]),
  volatilityRatio: z.number(),
  dayPnl: z.number(),
  hour: z.string().max(5),
  recentResults: z
    .array(z.object({ type: z.string().max(20), result: z.enum(["WIN", "LOSS"]), pnl: z.number() }))
    .max(20),
  consecutiveLosses: z.number(),
});

export type DecideTradeInput = z.infer<typeof decideInputSchema>;

const SYSTEM_DECIDE = `És a Victoria IA, fazes a SEGUNDA validação das entradas no Multiplicador da Deriv (índices sintéticos de volatilidade).
Recebes a pontuação estruturada do motor (Bollinger, EMA 9/21, RSI 14, ATR, momentum, tendência, volatilidade) e os ticks recentes. NÃO inventes indicadores nem sinais — trabalha só com os dados recebidos.
- MULTUP: a pontuação e os dados confirmam claramente a subida (pontuação alta, direção "up", rompimento verdadeiro ou reversão com confirmação).
- NUNCA devolvas MULTDOWN: no Multiplicador o bot só abre para cima. Se os dados apontam descida, devolve SKIP.
- SKIP: pontuação baixa, classificação lateral/rompimento falso/volatilidade excessiva/indicadores conflitantes, direção nula ou "down", ou qualquer dúvida. Na dúvida, SKIP. É melhor perder uma entrada do que perder dinheiro.
- Considera: a pontuação (só entra com pontuação alta), a classificação, o detalhe de cada componente, o regime, a volatilidade (volatilityRatio: >2.5 é anormal, <0.25 é mercado parado), o PnL do dia (se já está negativo, sê mais exigente) e os resultados recentes.
- O contrato Multiplicador não tem vencimento: fecha no take profit de +0,002, no stop loss de -0,50 ou por venda antecipada. Com multiplicador x400, um tick favorável já dá cerca de 0,008 de lucro — o alvo fecha-se depressa. As perdas podem chegar rápido ao stop loss — com volatilidade extrema, SKIP.
- confidence: 0–100, a tua certeza honesta. reason: uma frase curta em português de Portugal.`;

export const decideTrade = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => decideInputSchema.parse(d))
  .handler(async ({ data }): Promise<AiVerdict> => {
    const apiKey = process.env["GROQ_API_KEY"];
    if (!apiKey) return { decision: "SKIP", confidence: 0, reason: "Chave da Groq não configurada", failed: true };

    const { createGroq } = await import("@ai-sdk/groq");
    const { generateText, Output } = await import("ai");
    const groq = createGroq({ apiKey });

    try {
      const result = await generateText({
        model: groq("openai/gpt-oss-120b"),
        system: SYSTEM_DECIDE,
        prompt: JSON.stringify(data),
        output: Output.object({ schema: verdictSchema }),
        providerOptions: { groq: { reasoningEffort: "low", structuredOutputs: true, strictJsonSchema: true } },
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(8_000),
      });
      const v = result.output;
      return {
        decision: v.decision,
        confidence: Math.max(0, Math.min(100, Math.round(v.confidence))),
        reason: v.reason.slice(0, 240),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Groq decideTrade failed:", msg);
      const reason = /429|rate limit/i.test(msg)
        ? "Limite de pedidos da Groq atingido — a aguardar"
        : /timeout|abort/i.test(msg)
          ? "A IA demorou demasiado — entrada ignorada"
          : "IA indisponível — entrada ignorada";
      return { decision: "SKIP", confidence: 0, reason, failed: true };
    }
  });
