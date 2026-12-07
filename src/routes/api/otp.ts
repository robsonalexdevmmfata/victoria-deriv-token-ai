import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { DerivApiError, fetchOtpUrl } from "@/lib/deriv/rest";

const bodySchema = z.object({
  accountId: z.string().min(1).max(64),
});

/**
 * POST /api/otp — minta no servidor a URL de uso único do WebSocket
 * autenticado (válida 120s) para a conta indicada.
 * O token (DERIV_API_TOKEN) nunca sai do servidor: o navegador recebe só a URL.
 */
export const Route = createFileRoute("/api/otp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: "Pedido inválido" }, { status: 400 });

        const appId = process.env["DERIV_APP_ID"];
        const token = process.env["DERIV_API_TOKEN"];
        if (!appId || !token) {
          return Response.json(
            { error: "Credenciais da Deriv não configuradas no servidor (DERIV_APP_ID / DERIV_API_TOKEN)." },
            { status: 500 },
          );
        }

        try {
          const url = await fetchOtpUrl(token, appId, parsed.data.accountId);
          return Response.json({ url });
        } catch (e) {
          if (e instanceof DerivApiError) {
            const message =
              e.status === 401
                ? "Token ou App ID inválido. Confira DERIV_API_TOKEN e DERIV_APP_ID nas variáveis de ambiente do projeto no Vercel e, se preciso, gere um novo token na Deriv."
                : e.message;
            return Response.json({ error: message }, { status: e.status });
          }
          console.error("POST /api/otp failed:", e);
          return Response.json({ error: "Falha ao falar com a Deriv. Tente de novo." }, { status: 502 });
        }
      },
    },
  },
});
