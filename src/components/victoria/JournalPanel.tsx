import { useState } from "react";
import { Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { contractLabel } from "@/lib/bot/strategies";
import { closeReasonLabel } from "@/lib/bot/guardian";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Diário de operações + relatório simples: em que condições de mercado o
 * bot teve melhores resultados (por classificação do motor e por direção).
 * Não altera parâmetros automaticamente — é só leitura.
 */
export function JournalPanel({ bot }: { bot: VictoriaBot }) {
  const s = bot.journalSummary;
  const rows = bot.journal.slice(0, 10);
  /** Limpeza do histórico em dois passos (primeiro clique arma, segundo confirma). */
  const [confirmClear, setConfirmClear] = useState(false);
  const onClear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    bot.clearHistory();
  };
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-base">Diário e relatório</CardTitle>
        <Button
          variant={confirmClear ? "destructive" : "ghost"}
          size="sm"
          onClick={onClear}
          onBlur={() => setConfirmClear(false)}
          disabled={bot.running || bot.journal.length === 0}
        >
          <Trash2 /> {confirmClear ? "Confirmar limpeza?" : "Limpar histórico"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {s.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ainda sem operações registadas. Cada entrada e cada saída ficam aqui com a pontuação, a decisão da IA e o
            motivo do fecho.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border p-2">
                <div className="text-lg font-bold tabular-nums">{s.total}</div>
                <div className="text-xs text-muted-foreground">operações</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-lg font-bold tabular-nums text-success">{s.wins}</div>
                <div className="text-xs text-muted-foreground">ganhos</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-lg font-bold tabular-nums text-destructive">{s.closed - s.wins}</div>
                <div className="text-xs text-muted-foreground">perdas</div>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                P/L total ({s.closed} fechadas)
              </span>
              <span
                className={cn(
                  "text-base font-bold tabular-nums",
                  s.totalPnl > 0 ? "text-success" : s.totalPnl < 0 ? "text-destructive" : "",
                )}
              >
                {s.totalPnl >= 0 ? "+" : ""}
                {s.totalPnl.toFixed(3)} USD
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Média por operação: {s.avgPnl >= 0 ? "+" : ""}
              {s.avgPnl.toFixed(3)} USD — a média não é o total.
            </p>
            <div>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Melhores condições de mercado
              </div>
              {s.byClassification.length === 0 ? (
                <p className="text-xs text-muted-foreground">Ainda sem operações fechadas para comparar.</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {[...s.byClassification]
                    .sort((a, b) => b.winRate - a.winRate)
                    .slice(0, 5)
                    .map((c) => (
                      <li key={c.key} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5">
                        <span>{c.key}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {c.wins}/{c.trades} ganhos · {c.winRate}% · {c.avgPnl >= 0 ? "+" : ""}
                          {c.avgPnl.toFixed(3)} USD
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </div>
            <div>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Últimas operações
              </div>
              <ul className="space-y-1.5 text-xs">
                {rows.map((j) => (
                  <li key={j.id} className="rounded-md border px-2 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{contractLabel(j.direction)}</span>
                      <span
                        className={cn(
                          "tabular-nums font-semibold",
                          j.status === "WIN"
                            ? "text-success"
                            : j.status === "LOSS"
                              ? "text-destructive"
                              : "text-muted-foreground",
                        )}
                      >
                        {j.status === "OPEN" ? "aberta" : `${j.status} ${j.pnl != null ? `${j.pnl >= 0 ? "+" : ""}${j.pnl.toFixed(3)} USD` : ""}`}
                      </span>
                    </div>
                    <div className="mt-0.5 text-muted-foreground">
                      {j.classification ?? "sem classificação"}
                      {j.score != null ? ` · pontuação ${j.score}` : ""}
                      {j.aiDecision ? ` · IA: ${j.aiDecision} ${j.aiConfidence != null ? `(${j.aiConfidence}%)` : ""}` : ""}
                      {j.closeReason
                        ? ` · fecho: ${closeReasonLabel(j.closeReason, {
                            takeProfit:
                              j.mode === "accumulator"
                                ? bot.contractCfg.accuTakeProfit
                                : bot.contractCfg.multTakeProfit,
                            stopLoss:
                              j.mode === "accumulator"
                                ? bot.contractCfg.accuStopLoss
                                : bot.contractCfg.multStopLoss,
                            mode: j.mode === "accumulator" ? "accumulator" : "multiplier",
                          })}`
                        : ""}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
