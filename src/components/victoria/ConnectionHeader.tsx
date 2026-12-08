import { LogOut, Plug, RefreshCw, ShieldCheck, Wallet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/victoria/ThemeToggle";
import { NotificationCenter } from "@/components/victoria/NotificationCenter";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

const STATUS_LABEL = {
  connected: "Conectado",
  connecting: "A conectar",
  reconnecting: "A reconectar",
  disconnected: "Desconectado",
} as const;

export function ConnectionHeader({ bot }: { bot: VictoriaBot }) {
  const authed = bot.mode === "auth" && bot.account;
  const locked = bot.running || bot.authBusy;

  return (
    <header className="rounded-2xl border bg-card/80 p-4 backdrop-blur md:p-5">
      {/*
        Linha do título: logo + título (flexível) e os botões de tema e
        notificações (fixos, sem quebrar para a segunda linha). As pílulas
        de estado e saldos vão para a linha de baixo no celular e voltam
        para a mesma linha no desktop, quando há largura.
      */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-lg font-bold text-primary-foreground shadow-glow">
            V
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold tracking-tight">
              Victoria <span className="text-primary">IA</span>
            </h1>
            <p className="truncate text-xs text-muted-foreground">Robô de negociação de ticks · Deriv</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <NotificationCenter bot={bot} />
        </div>

        <div className="flex w-full flex-wrap items-center gap-3 lg:w-auto">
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
            placeholder="A obter do servidor…"
            disabled
            readOnly
            className="tabular"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Credenciais do servidor</Label>
          <div className="flex min-h-9 items-center gap-2 rounded-md border bg-background/60 px-3 py-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-success" />
            <span>
              Conta ligada com as credenciais configuradas no servidor. O token nunca sai do servidor nem fica
              guardado neste navegador.
            </span>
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
                  "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors active:scale-[0.98] disabled:opacity-50",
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
            <Button onClick={bot.connectAccount} disabled={locked} className="active:scale-[0.98]">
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

      {bot.authError && (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {bot.authError}
        </p>
      )}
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
