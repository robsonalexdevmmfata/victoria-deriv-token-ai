import { createFileRoute } from "@tanstack/react-router";

import { DerivApiError, fetchAccounts } from "@/lib/deriv/rest";
import type { DerivAccount } from "@/lib/deriv/types";

/**
 * GET /api/connect — contas da Deriv com as credenciais do servidor.
 * O token (DERIV_API_TOKEN) nunca sai do servidor: o navegador recebe só
 * App ID, lista de contas e os resumos demo/real (loginid, saldo, moeda).
 */
export const Route = createFileRoute("/api/connect")({
  server: {
    handlers: {
      GET: async () => {
        const appId = process.env["DERIV_APP_ID"];
        const token = process.env["DERIV_API_TOKEN"];
        if (!appId || !token) {
          return Response.json(
            { error: "Credenciais da Deriv não configuradas no servidor (DERIV_APP_ID / DERIV_API_TOKEN)." },
            { status: 500 },
          );
        }

        try {
          const accounts: DerivAccount[] = await fetchAccounts(token, appId);
          const pick = (type: "demo" | "real") => {
            const acc =
              accounts.find((a) => a.account_type === type && a.status === "active") ??
              accounts.find((a) => a.account_type === type);
            return acc ? { loginid: acc.account_id, balance: acc.balance, currency: acc.currency } : null;
          };
          return Response.json({ appId, accounts, demo: pick("demo"), real: pick("real") });
        } catch (e) {
          if (e instanceof DerivApiError) {
            const message =
              e.status === 401
                ? "Token ou App ID inválido. Confira DERIV_API_TOKEN e DERIV_APP_ID nas variáveis de ambiente do projeto no Vercel e, se preciso, gere um novo token na Deriv."
                : e.message;
            return Response.json({ error: message }, { status: e.status });
          }
          console.error("GET /api/connect failed:", e);
          return Response.json({ error: "Falha ao falar com a Deriv. Tente de novo." }, { status: 502 });
        }
      },
    },
  },
});
