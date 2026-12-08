import { useState } from "react";
import { Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { contractLabel } from "@/lib/bot/strategies";
import { closeReasonLabel } from "@/lib/bot/guardian";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function KpiGrid({ bot }: { bot: VictoriaBot }) {
  const { stats } = bot;
  const items = [
    { label: "Total de operações", value: String(stats.total), tone: "" },
    { label: "Vitórias", value: String(stats.wins), tone: "text-success" },
    { label: "Derrotas", value: String(stats.losses), tone: "text-destructive" },
    { label: "Taxa de acerto", value: `${stats.winRate.toFixed(1)}%`, tone: "text-primary" },
    {
      label: "Lucro / Prejuízo",
      value: `${stats.pnl >= 0 ? "+" : ""}${stats.pnl.toFixed(2)} USD`,
      tone: stats.pnl > 0 ? "text-success" : stats.pnl < 0 ? "text-destructive" : "",
    },
    {
      label: "Lucro do dia",
      value: `${stats.dailyPnl >= 0 ? "+" : ""}${stats.dailyPnl.toFixed(2)} USD`,
      tone: stats.dailyPnl > 0 ? "text-success" : stats.dailyPnl < 0 ? "text-destructive" : "",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
      {items.map((k) => (
        <div key={k.label} className="min-w-0 overflow-hidden rounded-xl border bg-card/80 p-3 sm:p-4">
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{k.label}</div>
          <div className={cn("tabular mt-1 whitespace-nowrap text-lg font-bold sm:text-2xl", k.tone)}>
            {k.value}
          </div>
        </div>
      ))}
    </div>
  );
}

const fmt = (n: number | null, d = 2) => (n == null ? "—" : n.toFixed(d));

/** Rótulo do fecho com os valores configurados (TP Stop / Stop Loss reais). */
function closeLabelFor(
  bot: VictoriaBot,
  t: { mode: string; closeReason: Parameters<typeof closeReasonLabel>[0] | null },
): string {
  if (!t.closeReason) return "—";
  const isAccu = t.mode === "accumulator";
  return closeReasonLabel(t.closeReason, {
    takeProfit: isAccu ? bot.contractCfg.accuTakeProfit : bot.contractCfg.multTakeProfit,
    stopLoss: isAccu ? bot.contractCfg.accuStopLoss : bot.contractCfg.multStopLoss,
    mode: isAccu ? "accumulator" : "multiplier",
  });
}

export function TradesTable({ bot }: { bot: VictoriaBot }) {
  const pip = bot.ticks[bot.ticks.length - 1]?.pipSize ?? 2;
  /** Limpeza do histórico em dois passos (primeiro clique arma, segundo confirma). */
  const [confirmClear, setConfirmClear] = useState(false);
  const hasHistory = bot.trades.length > 0 || bot.journal.length > 0;
  const onClear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    bot.clearHistory();
  };
  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">Operações em tempo real</CardTitle>
        <Button
          variant={confirmClear ? "destructive" : "ghost"}
          size="sm"
          onClick={onClear}
          onBlur={() => setConfirmClear(false)}
          disabled={bot.running || !hasHistory}
        >
          <Trash2 /> {confirmClear ? "Confirmar limpeza?" : "Limpar histórico"}
        </Button>
      </CardHeader>
      <CardContent>
        {bot.trades.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Ainda sem operações. Ligue a conta e inicie o bot.
          </p>
        ) : (
          <>
            {/* Celular: cartões empilhados (a tabela de 13 colunas não cabe). */}
            <div className="max-h-[420px] space-y-2 overflow-auto md:hidden">
              {bot.trades.map((t) => (
                <div key={t.id} className="rounded-xl border bg-background/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      #{t.id} · {new Date(t.time).toLocaleTimeString("pt-PT")} · {t.symbol}
                    </span>
                    <span
                      className={cn(
                        "text-sm font-semibold tabular-nums",
                        t.pnl == null ? "" : t.pnl > 0 ? "text-success" : t.pnl < 0 ? "text-destructive" : "",
                      )}
                    >
                      {t.pnl == null ? "—" : `${t.pnl > 0 ? "+" : ""}${t.pnl.toFixed(3)} USD`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{contractLabel(t.type)}</span>
                    <Badge
                      className={cn(
                        "font-sans",
                        t.status === "WIN" && "bg-success text-success-foreground hover:bg-success",
                        t.status === "LOSS" && "bg-destructive text-destructive-foreground hover:bg-destructive",
                        t.status === "OPEN" && "bg-muted text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {t.status === "OPEN" ? "ABERTA" : t.status}
                    </Badge>
                    {t.soldEarly && (
                      <span className="text-[10px] text-muted-foreground">venda antecipada</span>
                    )}
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted-foreground">Entrada</dt>
                    <dd className="text-right tabular-nums">{fmt(t.entry, pip)}</dd>
                    <dt className="text-muted-foreground">Saída</dt>
                    <dd className="text-right tabular-nums">{fmt(t.exit, pip)}</dd>
                    <dt className="text-muted-foreground">Investido</dt>
                    <dd className="text-right tabular-nums">{t.stake.toFixed(2)} USD</dd>
                    <dt className="text-muted-foreground">Melhor lucro</dt>
                    <dd className="text-right tabular-nums">
                      {t.peakProfit > 0 ? `+${t.peakProfit.toFixed(3)} USD` : "—"}
                    </dd>
                    <dt className="text-muted-foreground">Payout máx.</dt>
                    <dd className="text-right tabular-nums">
                      {t.maxPayout == null ? "—" : `${t.maxPayout.toFixed(2)} USD`}
                    </dd>
                    <dt className="text-muted-foreground">Motivo da entrada</dt>
                    <dd className="truncate text-right text-muted-foreground" title={t.entryReason ?? ""}>
                      {t.entryReason ?? "—"}
                    </dd>
                    <dt className="text-muted-foreground">Fecho</dt>
                    <dd className="text-right text-muted-foreground">
                      {closeLabelFor(bot, t)}
                    </dd>
                  </dl>
                </div>
              ))}
            </div>
            {/* Desktop: tabela completa (13 colunas, com rolagem própria). */}
            <div className="hidden max-h-[420px] overflow-auto rounded-lg border md:block">
              <Table>
                <TableHeader className="sticky top-0 bg-card">
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Hora</TableHead>
                    <TableHead>Ativo</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead className="text-right">Entrada</TableHead>
                    <TableHead className="text-right">Saída</TableHead>
                    <TableHead className="text-right">Investido</TableHead>
                    <TableHead className="text-right">Payout máx.</TableHead>
                    <TableHead className="text-right">Melhor lucro</TableHead>
                    <TableHead className="text-right">L/P</TableHead>
                    <TableHead>Resultado</TableHead>
                    <TableHead>Motivo da entrada</TableHead>
                    <TableHead>Fecho</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bot.trades.map((t) => (
                    <TableRow key={t.id} className="tabular text-xs">
                      <TableCell className="text-muted-foreground">{t.id}</TableCell>
                      <TableCell>{new Date(t.time).toLocaleTimeString("pt-PT")}</TableCell>
                      <TableCell>{t.symbol}</TableCell>
                      <TableCell className="font-sans font-semibold">{contractLabel(t.type)}</TableCell>
                      <TableCell className="text-right">{fmt(t.entry, pip)}</TableCell>
                      <TableCell className="text-right">{fmt(t.exit, pip)}</TableCell>
                      <TableCell className="text-right">{t.stake.toFixed(2)}</TableCell>
                      <TableCell className="text-right">{t.maxPayout == null ? "—" : t.maxPayout.toFixed(2)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {t.peakProfit > 0 ? `+${t.peakProfit.toFixed(3)}` : "—"}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-semibold",
                          t.pnl == null ? "" : t.pnl > 0 ? "text-success" : t.pnl < 0 ? "text-destructive" : "",
                        )}
                      >
                        {t.pnl == null ? "—" : `${t.pnl > 0 ? "+" : ""}${t.pnl.toFixed(3)}`}
                      </TableCell>
                      <TableCell>
                        <Badge
                          className={cn(
                            "font-sans",
                            t.status === "WIN" && "bg-success text-success-foreground hover:bg-success",
                            t.status === "LOSS" && "bg-destructive text-destructive-foreground hover:bg-destructive",
                            t.status === "OPEN" && "bg-muted text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {t.status === "OPEN" ? "ABERTA" : t.status}
                        </Badge>
                        {t.soldEarly && (
                          <span className="ml-1 text-[10px] text-muted-foreground">venda antecipada</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-44 truncate text-muted-foreground" title={t.entryReason ?? ""}>
                        {t.entryReason ?? "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {closeLabelFor(bot, t)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
