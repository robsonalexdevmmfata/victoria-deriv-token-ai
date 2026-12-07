import type { DerivAccount, DerivRestError } from "./types";

export const DERIV_API_BASE = "https://api.derivws.com";
export const DERIV_PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";

/** Erro da API REST da Deriv com o status HTTP, para as rotas do servidor o repassarem. */
export class DerivApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DerivApiError";
    this.status = status;
  }
}

function headers(token: string, appId: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Deriv-App-ID": appId,
    "Content-Type": "application/json",
  };
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { errors?: DerivRestError[] };
    const msg = body.errors?.[0]?.message;
    if (msg) return msg;
  } catch {
    /* ignore */
  }
  if (res.status === 401) return "Token ou App ID inválido";
  return `Erro ${res.status}`;
}

export async function fetchAccounts(token: string, appId: string): Promise<DerivAccount[]> {
  const res = await fetch(`${DERIV_API_BASE}/trading/v1/options/accounts`, {
    method: "GET",
    headers: headers(token, appId),
  });
  if (!res.ok) throw new DerivApiError(res.status, await readError(res));
  const body = (await res.json()) as { data?: DerivAccount[] };
  return body.data ?? [];
}

/** Returns a one-time authenticated WebSocket URL (valid 120s, single use). */
export async function fetchOtpUrl(token: string, appId: string, accountId: string): Promise<string> {
  const res = await fetch(
    `${DERIV_API_BASE}/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
    { method: "POST", headers: headers(token, appId) },
  );
  if (!res.ok) throw new DerivApiError(res.status, await readError(res));
  const body = (await res.json()) as { data?: { url?: string } };
  if (!body.data?.url) throw new Error("A Deriv não devolveu o endereço de ligação");
  return body.data.url;
}
