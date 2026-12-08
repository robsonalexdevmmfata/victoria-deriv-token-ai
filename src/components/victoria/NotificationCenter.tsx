import { useState } from "react";
import { Bell, BellRing, CheckCheck, Trash2, TrendingDown, TrendingUp, Volume2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { browserNotificationsSupported, type AppNotification } from "@/lib/bot/notifications";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

/**
 * Central de notificações: sino no cabeçalho com contador de não lidas e
 * histórico de aberturas/fechos de ordens (persistido localmente).
 * Inclui os toggles de notificações do navegador e de som/vibração.
 */
export function NotificationCenter({ bot }: { bot: VictoriaBot }) {
  const [open, setOpen] = useState(false);
  const unread = bot.unreadNotifications;
  const supported = browserNotificationsSupported();

  return (
    <div className="relative">
      <Button
        variant="outline"
        size="icon"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) bot.markNotificationsRead();
        }}
        aria-label={`Notificações${unread > 0 ? ` (${unread} não lidas)` : ""}`}
        className="relative h-11 w-11"
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Button>

      {open && (
        <>
          <button
            aria-label="Fechar notificações"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 z-50 mt-2 w-[320px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <BellRing className="size-4 text-primary" /> Notificações
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={bot.markNotificationsRead}
                  disabled={unread === 0}
                  className="h-8 px-2 text-xs"
                >
                  <CheckCheck className="size-3.5" /> Lidas
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={bot.clearNotifications}
                  disabled={bot.notifications.length === 0}
                  className="h-8 px-2 text-xs"
                >
                  <Trash2 className="size-3.5" /> Limpar
                </Button>
                <Button variant="ghost" size="icon" onClick={() => setOpen(false)} className="h-8 w-8">
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            <div className="space-y-2 border-b px-3 py-2 text-xs">
              <label className="flex items-center justify-between gap-2">
                <span>
                  Notificações do navegador
                  <span className="block text-[11px] text-muted-foreground">
                    {supported
                      ? "Avisa mesmo noutra aba (com a página aberta)."
                      : "O navegador não suporta notificações."}
                  </span>
                </span>
                <Switch
                  checked={bot.browserNotifyEnabled}
                  disabled={!supported}
                  onCheckedChange={(v) => {
                    void bot.setBrowserNotifyEnabled(v);
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Volume2 className="size-4 text-muted-foreground" /> Som e vibração
                </span>
                <Switch checked={bot.soundEnabled} onCheckedChange={bot.setSoundEnabled} />
              </label>
            </div>

            <div className="max-h-[320px] overflow-y-auto">
              {bot.notifications.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                  Sem notificações ainda — as aberturas e fechos de ordens aparecem aqui.
                </p>
              ) : (
                bot.notifications.map((n) => <NotificationRow key={n.id} n={n} />)
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function NotificationRow({ n }: { n: AppNotification }) {
  const isOpen = n.kind === "open";
  return (
    <div className={cn("flex gap-2 border-b px-3 py-2 text-xs last:border-0", !n.read && "bg-primary/5")}>
      <span
        className={cn(
          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full",
          isOpen ? "bg-primary/15 text-primary" : n.title.includes("WIN") ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
        )}
      >
        {isOpen ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">{n.title}</span>
          <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
            {new Date(n.at).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        </div>
        <p className="mt-0.5 text-muted-foreground">{n.body}</p>
      </div>
      {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
    </div>
  );
}
