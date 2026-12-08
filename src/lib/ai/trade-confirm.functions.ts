import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import type { AiVerdict } from "@/lib/bot/ai";

const contract = z.enum(["CALL", "PUT", "DIGITEVEN", "DIGITODD", "ACCU", "MULTUP", "MULTDOWN"]);

const inputSchema = z.object({
  symbol: z.string().max(40),
  strategy: z.string().max(40),
  /** Modo de contrato selecionado no painel (opcional: chamadas antigas sem modo usam rise_fall). */
  mode: z.enum(["rise_fall", "digit", "accumulator", "multiplier"]).optional().default("rise_fall"),
  /**
   * Escopo de análise: no modo Acumulador é "Só <símbolo>" — a IA analisa
   * SÓ esse símbolo e nunca os outros Volatility. Noutros modos é omitido.
   */
  scope: z.string().max(80).optional(),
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
- ESCOPO: analisa SEMPRE só o símbolo enviado no campo symbol — nunca outros índices de volatilidade.
  No modo Acumulador (mode = "accumulator") o campo scope diz "Só <símbolo>": analisa só esse ativo,
  com os ticks enviados no campo market. Não compares nem sugiras outros Volatility.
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
