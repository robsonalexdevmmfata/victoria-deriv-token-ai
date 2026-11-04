import { useState } from "react";
import { Eye, EyeOff, LogOut, Plug, RefreshCw, Wallet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

const STATUS_LABEL = {
  connected: "Conectado",
  connecting: "A conectar",
  reconnecting: "A reconectar",
  disconnected: "Desconectado",
} as const;

export function ConnectionHeader({ bot }: { bot: VictoriaBot }) {
  const [showToken, setShowToken] = useState(false);
  const authed = bot.mode === "auth" && bot.account;
  const locked = bot.running || bot.authBusy;

  return (
    <header className="rounded-2xl border bg-card/80 p-4 backdrop-blur md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-primary text-lg font-bold text-primary-foreground shadow-glow">
            V
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">
              Victoria <span className="text-primary">IA</span>
            </h1>
            <p className="text-xs text-muted-foreground">Robô de negociação de ticks · Deriv</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatusPill status={bot.status} ping={bot.ping} mode={bot.mode} />
          <BalancePill
            label="Saldo Demo"
            data={bot.balances.demo}
            active={!!authed && bot.account!.account_type === "demo"}
            tone="primary"
          />
          <BalancePill
            label="Saldo Real"
            data={bot.balances.real}
            active={!!authed && bot.account!.account_type === "real"}
            tone="warning"
          />
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1.6fr_auto_auto] md:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="app-id">App ID da Deriv</Label>
          <Input
            id="app-id"
            value={bot.appId}
            onChange={(e) => bot.setAppId(e.target.value)}
            placeholder="Ex.: 34QZfej35Xyyw…"
            disabled={locked || !!authed}
            className="tabular"
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="api-token">Token de API</Label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={bot.remember} onCheckedChange={bot.setRemember} aria-label="Lembrar neste navegador" />
              Lembrar neste navegador
            </label>
          </div>
          <div className="relative">
            <Input
              id="api-token"
              type={showToken ? "text" : "password"}
              value={bot.token}
              onChange={(e) => bot.setToken(e.target.value)}
              placeholder="pat_…"
              autoComplete="off"
              disabled={locked || !!authed}
              className="tabular pr-10"
            />
            <button
              type="button"
              onClick={() => setShowToken((s) => !s)}
              className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted-foreground hover:text-foreground"
              aria-label={showToken ? "Ocultar token" : "Mostrar token"}
            >
              {showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Ambiente</Label>
          <div className="flex rounded-lg border bg-background/60 p-1" role="radiogroup" aria-label="Ambiente">
            {(["demo", "real"] as const).map((e) => (
              <button
                key={e}
                role="radio"
                aria-checked={bot.env === e}
                disabled={locked}
                onClick={() => bot.changeEnv(e)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50",
                  bot.env === e
                    ? e === "demo"
                      ? "bg-primary text-primary-foreground"
                      : "bg-warning text-warning-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {e === "demo" ? "Demo / Virtual" : "Conta Real"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-2">
          {authed ? (
            <Button variant="outline" onClick={bot.disconnectAccount} disabled={bot.running}>
              <LogOut /> Sair
            </Button>
          ) : (
            <Button onClick={bot.connectAccount} disabled={locked}>
              <Plug /> {bot.authBusy ? "A ligar…" : "Ligar conta"}
            </Button>
          )}
          {bot.mode === "off" && (
            <Button variant="secondary" onClick={bot.reconnect} aria-label="Reconectar">
              <RefreshCw />
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

function BalancePill({
  label,
  data,
  active,
  tone,
}: {
  label: string;
  data: VictoriaBot["balances"]["demo"];
  active: boolean;
  tone: "primary" | "warning";
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl border bg-background/60 px-3 py-2",
        active && (tone === "primary" ? "border-primary/60" : "border-warning/60"),
      )}
    >
      <Wallet className={cn("size-4", active ? (tone === "primary" ? "text-primary" : "text-warning") : "text-muted-foreground")} />
      <div className="leading-tight">
        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
          {label}
          {active && (
            <span
              className={cn(
                "rounded px-1 text-[9px] font-bold",
                tone === "primary" ? "bg-primary text-primary-foreground" : "bg-warning text-warning-foreground",
              )}
            >
              ATIVA
            </span>
          )}
        </div>
        <div className="tabular text-sm font-semibold">
          {data ? `${data.value.toFixed(2)} ${data.currency}` : "—"}
        </div>
        {data && <div className="tabular text-[10px] text-muted-foreground">{data.accountId}</div>}
      </div>
    </div>
  );
}

function StatusPill({
  status,
  ping,
  mode,
}: {
  status: VictoriaBot["status"];
  ping: number | null;
  mode: VictoriaBot["mode"];
}) {
  const color =
    status === "connected" ? "bg-success" : status === "disconnected" ? "bg-destructive" : "bg-warning";
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-background/60 px-3 py-2">
      <span className="relative flex size-2.5">
        {status !== "disconnected" && (
          <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", color)} />
        )}
        <span className={cn("relative inline-flex size-2.5 rounded-full", color)} />
      </span>
      <div className="leading-tight">
        <div className="text-sm font-semibold">{STATUS_LABEL[status]}</div>
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
          {mode === "auth" ? "Conta autenticada" : mode === "public" ? "Só dados de mercado" : "Kill-switch ativo"}
        </div>
      </div>
      <div className="tabular rounded-md bg-muted px-2 py-1 text-xs">{ping != null ? `${ping} ms` : "— ms"}</div>
    </div>
  );
}
