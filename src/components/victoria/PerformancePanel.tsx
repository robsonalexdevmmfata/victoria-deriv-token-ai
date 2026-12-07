import { Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { contractLabel } from "@/lib/bot/strategies";
import { CLOSE_REASON_LABELS } from "@/lib/bot/guardian";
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
        <div key={k.label} className="rounded-xl border bg-card/80 p-4">
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{k.label}</div>
          <div className={cn("tabular mt-1 text-2xl font-bold", k.tone)}>{k.value}</div>
        </div>
      ))}
    </div>
  );
}

const fmt = (n: number | null, d = 2) => (n == null ? "—" : n.toFixed(d));

export function TradesTable({ bot }: { bot: VictoriaBot }) {
  const pip = bot.ticks[bot.ticks.length - 1]?.pipSize ?? 2;
  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Operações em tempo real</CardTitle>
        <Button variant="ghost" size="sm" onClick={bot.resetSession} disabled={bot.running || !bot.trades.length}>
          <Trash2 /> Limpar
        </Button>
      </CardHeader>
      <CardContent>
        <div className="max-h-[420px] overflow-auto rounded-lg border">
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
              {bot.trades.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={13} className="py-10 text-center text-sm text-muted-foreground">
                    Ainda sem operações. Ligue a conta e inicie o bot.
                  </TableCell>
                </TableRow>
              ) : (
                bot.trades.map((t) => (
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
                      {t.closeReason ? CLOSE_REASON_LABELS[t.closeReason] : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
