import { cn } from "@/lib/utils";
import { contractLabel } from "@/lib/bot/strategies";
import { guardianFloor } from "@/lib/bot/guardian";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Painel da operação aberta: direção, stake, multiplicador, P/L atual,
 * melhor lucro atingido, valor de venda disponível, TP/SL, trailing stop,
 * estado da venda antecipada e motivo da decisão da IA.
 *
 * O P/L é ao vivo: a Deriv transmite o contrato aberto a cada tick
 * (`proposal_open_contract` com subscrição) e o painel atualiza a cada
 * tick — o selo "AO VIVO" mostra a hora da última atualização.
 */
export function OpenPositionPanel({ bot }: { bot: VictoriaBot }) {
  const open = bot.trades.filter((t) => t.status === "OPEN");
  const updatedAt = bot.openPositionUpdatedAt;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          Operação aberta
          <span className="flex items-center gap-2">
            {open.length > 0 && updatedAt != null && (
              <span className="flex items-center gap-1.5 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-success" />
                </span>
                AO VIVO · {new Date(updatedAt).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
            )}
            {open.length > 0 && (
              <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
                {open.length} {open.length === 1 ? "contrato" : "contratos"}
              </span>
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma operação aberta neste momento.</p>
        ) : (
          open.map((t) => {
            const pnl = t.pnl ?? 0;
            // Cada modo mostra os seus próprios números: o Acumulador mostra
            // taxa de crescimento e take profit do ACCU; o Multiplicador
            // mostra multiplicador, TP/SL e trailing stop. Antes, uma ordem
            // de Acumulador aparecia com "×400" e TP/SL do Multiplicador.
            const isAccu = t.mode === "accumulator";
            const isMult = t.mode === "multiplier";
            const takeProfit = isAccu ? bot.contractCfg.accuTakeProfit : bot.contractCfg.multTakeProfit;
            const stopLoss = bot.contractCfg.multStopLoss;
            const floor = isMult
              ? guardianFloor(t.peakProfit, {
                  takeProfit,
                  stopLoss: bot.contractCfg.multStopLoss,
                  trailingEnabled: bot.contractCfg.multTrailingEnabled,
                  trailingTrigger: bot.contractCfg.multTrailingTrigger,
                  trailingGiveback: bot.contractCfg.multTrailingGiveback,
                })
              : null;
            return (
              <div key={t.id} className="rounded-xl border p-3">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <div className="font-semibold">{contractLabel(t.type)}</div>
                    <div className="text-xs text-muted-foreground">Lucro / prejuízo ao vivo</div>
                  </div>
                  <span
                    className={cn(
                      "tabular-nums text-3xl font-bold tracking-tight",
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
                  {isAccu ? (
                    <>
                      <dt className="text-muted-foreground">Crescimento por tick</dt>
                      <dd className="text-right tabular-nums">
                        {(bot.contractCfg.growthRate * 100).toFixed(0)}%
                      </dd>
                      <dt className="text-muted-foreground">Payout máximo</dt>
                      <dd className="text-right tabular-nums">
                        {t.maxPayout != null ? `$${t.maxPayout.toFixed(2)}` : "—"}
                      </dd>
                    </>
                  ) : isMult ? (
                    <>
                      <dt className="text-muted-foreground">Multiplicador</dt>
                      <dd className="text-right tabular-nums">×{bot.contractCfg.multiplier}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">Melhor lucro atingido</dt>
                  <dd className="text-right tabular-nums">+{t.peakProfit.toFixed(3)} USD</dd>
                  <dt className="text-muted-foreground">Valor de venda</dt>
                  <dd className="text-right tabular-nums">
                    {t.sellPrice != null ? `$${t.sellPrice.toFixed(3)}` : "—"}
                  </dd>
                  {isAccu && (
                    <>
                      <dt className="text-muted-foreground">TP Stop</dt>
                      <dd className="text-right tabular-nums font-semibold text-success">
                        +US$ {takeProfit.toFixed(2)}
                      </dd>
                      <dt className="text-muted-foreground">Margem Stop Loss</dt>
                      <dd className="text-right tabular-nums">
                        -{bot.contractCfg.accuStopLoss.toFixed(3)} USD
                      </dd>
                    </>
                  )}
                  {isMult && (
                    <>
                      <dt className="text-muted-foreground">Take Profit</dt>
                      <dd className="text-right tabular-nums">+{takeProfit.toFixed(3)} USD</dd>
                    </>
                  )}
                  {isMult && (
                    <>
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
                    </>
                  )}
                  {isAccu && (
                    <>
                      <dt className="text-muted-foreground">Se a faixa romper</dt>
                      <dd className="text-right">perde-se o stake</dd>
                    </>
                  )}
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
          {/*
            O texto depende do MODO selecionado, não de haver uma ordem
            aberta: sem ordem aberta, `open` está vazio e a condição antiga
            (`open.some(...)`) caía sempre no texto do Multiplicador
            (+0,002 / -0,50) mesmo com o Acumulador selecionado.
          */}
          {bot.contractMode === "accumulator" || open.some((t) => t.mode === "accumulator")
            ? `Acumulador: cresce por tick dentro da faixa; se a faixa romper, perde-se o stake. Vende ao atingir o TP Stop (+US$ ${bot.contractCfg.accuTakeProfit.toFixed(2)}) ou a Margem Stop Loss (-US$ ${bot.contractCfg.accuStopLoss.toFixed(3)}). Se o preço encostar na barreira com lucro parcial (≥ metade do TP Stop), vende antes do rompimento.`
            : `No negativo o bot aguarda a recuperação; fecha ao atingir +${bot.contractCfg.multTakeProfit.toFixed(3)} USD ou o Stop Loss de −${bot.contractCfg.multStopLoss.toFixed(2)} USD.`}
        </p>
      </CardContent>
    </Card>
  );
}
