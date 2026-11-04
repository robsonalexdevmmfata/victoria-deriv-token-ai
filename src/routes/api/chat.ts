import { createFileRoute } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { z } from "zod";

const bodySchema = z.object({
  messages: z.array(z.any()).min(1).max(80),
  context: z.record(z.unknown()).optional(),
});

const SYSTEM = `És a Victoria IA, assistente de negociação de ticks na Deriv, dentro do painel do utilizador.
Responde sempre em português de Portugal, de forma curta e prática.
Tens acesso a um retrato atual do painel (saldos Demo e Real, estratégia, sinal, gestão de risco, resultados e ticks recentes).
Ajuda o utilizador a melhorar a taxa de acerto: analisa os resultados, sugere estratégia, confiança mínima, janela de análise,
stake, stop loss e take profit adequados ao saldo. Sê honesto: nenhum robô garante lucro e índices sintéticos são aleatórios.
Recomenda testar sempre na conta Demo antes da Real. Não inventes números que não estejam no retrato.`;

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: "Pedido inválido" }, { status: 400 });

        const apiKey = process.env["GROQ_API_KEY"];
        if (!apiKey) return Response.json({ error: "Chave da Groq não configurada" }, { status: 500 });

        const { createGroq } = await import("@ai-sdk/groq");
        const { streamText, convertToModelMessages } = await import("ai");
        const groq = createGroq({ apiKey });
        const messages = parsed.data.messages as UIMessage[];
        const context = parsed.data.context
          ? `\n\nRetrato atual do painel (JSON):\n${JSON.stringify(parsed.data.context).slice(0, 12_000)}`
          : "";

        const result = streamText({
          model: groq("openai/gpt-oss-120b"),
          system: SYSTEM + context,
          messages: await convertToModelMessages(messages),
          providerOptions: { groq: { reasoningEffort: "medium" } },
          abortSignal: request.signal,
        });

        return result.toUIMessageStreamResponse({
          originalMessages: messages,
          onError: (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            console.error("Groq chat failed:", msg);
            if (/429|rate limit/i.test(msg)) return "Limite de pedidos da Groq atingido. Tente daqui a um minuto.";
            if (/401|invalid api key/i.test(msg)) return "A chave da Groq foi recusada.";
            return "A IA não conseguiu responder agora.";
          },
        });
      },
    },
  },
});
