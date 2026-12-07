import { cn } from "@/lib/utils";
import { contractLabel } from "@/lib/bot/strategies";
import { guardianFloor } from "@/lib/bot/guardian";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Painel da operação aberta: direção, stake, multiplicador, P/L atual,
 * melhor lucro atingido, valor de venda disponível, TP/SL, trailing stop,
 * estado da venda antecipada e motivo da decisão da IA.
 */
export function OpenPositionPanel({ bot }: { bot: VictoriaBot }) {
  const open = bot.trades.filter((t) => t.status === "OPEN");
  const takeProfit = bot.contractCfg.multTakeProfit;
  const stopLoss = bot.contractCfg.multStopLoss;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-base">
          Operação aberta
          {open.length > 0 && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
              {open.length} {open.length === 1 ? "contrato" : "contratos"}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma operação aberta neste momento.</p>
        ) : (
          open.map((t) => {
            const pnl = t.pnl ?? 0;
            const floor = guardianFloor(t.peakProfit, {
              takeProfit,
              trailingEnabled: bot.contractCfg.multTrailingEnabled,
              trailingTrigger: bot.contractCfg.multTrailingTrigger,
              trailingGiveback: bot.contractCfg.multTrailingGiveback,
            });
            return (
              <div key={t.id} className="rounded-xl border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{contractLabel(t.type)}</span>
                  <span
                    className={cn(
                      "tabular-nums font-semibold",
                      pnl > 0 ? "text-success" : pnl < 0 ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {pnl >= 0 ? "+" : ""}
                    {pnl.toFixed(3)} USD
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <dt className="text-muted-foreground">Valor investido</dt>
                  <dd className="text-right tabular-nums">${t.stake.toFixed(2)}</dd>
                  <dt className="text-muted-foreground">Multiplicador</dt>
                  <dd className="text-right tabular-nums">×{bot.contractCfg.multiplier}</dd>
                  <dt className="text-muted-foreground">Melhor lucro atingido</dt>
                  <dd className="text-right tabular-nums">+{t.peakProfit.toFixed(3)} USD</dd>
                  <dt className="text-muted-foreground">Valor de venda</dt>
                  <dd className="text-right tabular-nums">
                    {t.sellPrice != null ? `$${t.sellPrice.toFixed(3)}` : "—"}
                  </dd>
                  <dt className="text-muted-foreground">Take Profit</dt>
                  <dd className="text-right tabular-nums">+{takeProfit.toFixed(3)} USD</dd>
                  <dt className="text-muted-foreground">Stop Loss</dt>
                  <dd className="text-right tabular-nums">-{stopLoss.toFixed(2)} USD</dd>
                  <dt className="text-muted-foreground">Piso do trailing stop</dt>
                  <dd className="text-right tabular-nums">
                    {bot.contractCfg.multTrailingEnabled
                      ? floor != null
                        ? `+${floor.toFixed(3)} USD`
                        : "ainda não ativado"
                      : "desativado"}
                  </dd>
                  <dt className="text-muted-foreground">Venda antecipada</dt>
                  <dd className="text-right">
                    {t.soldEarly ? "a vender…" : bot.contractCfg.earlySell ? "ativa" : "desativada"}
                  </dd>
                </dl>
                {t.entryReason && (
                  <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">Motivo da IA: </span>
                    {t.entryReason}
                  </p>
                )}
              </div>
            );
          })
        )}
        <p className="text-xs text-muted-foreground">
          No negativo o bot aguarda a recuperação; fecha ao atingir +0,003 USD ou o Stop Loss de −0,50 USD.
        </p>
      </CardContent>
    </Card>
  );
}
