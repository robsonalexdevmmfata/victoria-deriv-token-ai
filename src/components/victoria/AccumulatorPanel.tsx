import { ArrowDownRight, ArrowUpRight, Minus, TrendingUp } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { symbolName } from "@/lib/deriv/symbols";
import {
  accumulatorBarriers,
  accumulatorProgress,
  accumulatorTicksElapsed,
} from "@/lib/bot/accumulator";
import { chartYDomain } from "@/lib/bot/chart";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

/**
 * Gráfico do Acumulador — painel próprio do modo Acumulador (ACCU).
 *
 * Mostra, no mesmo sítio, o gráfico de ticks do símbolo do acumulador
 * (com a entrada e as barreiras da faixa desenhadas) E a ordem aberta
 * dele: entrada, P/L ao vivo, crescimento acumulado, ticks dentro da
 * faixa, distância à barreira e progresso até ao take profit.
 *
 * A IA analisa SÓ este símbolo — o selo no cabeçalho diz qual é, e o
 * motor nunca varre os outros Volatility enquanto este modo está ativo.
 */
export function AccumulatorPanel({ bot }: { bot: VictoriaBot }) {
  const view = bot.ticks.slice(-50);
  const last = view[view.length - 1];
  const prev = view[view.length - 2];
  const dir = last && prev ? Math.sign(last.quote - prev.quote) : 0;
  const pip = last?.pipSize ?? 2;
  const data = view.map((t, i) => ({
    i,
    quote: t.quote,
    time:
      t.epoch > 0
        ? new Date(t.epoch * 1000).toLocaleTimeString("pt-PT", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
        : "",
  }));

  // Ordem aberta do Acumulador (só há uma de cada vez — maxOpenTrades trava).
  const open =
    bot.trades.find((t) => t.status === "OPEN" && t.mode === "accumulator") ??
    (bot.contractMode === "accumulator" ? bot.trades.find((t) => t.status === "OPEN") : undefined);
  const entry = open?.entry ?? null;
  const growthRate = bot.contractCfg.growthRate;
  const barriers = entry != null ? accumulatorBarriers(entry, growthRate) : null;
  const ticksElapsed = open ? accumulatorTicksElapsed(bot.ticks, open.time) : 0;
  const progress =
    entry != null && last
      ? accumulatorProgress({
          entrySpot: entry,
          stake: open?.stake ?? 0,
          growthRate,
          takeProfit: bot.contractCfg.accuTakeProfit,
          currentQuote: last.quote,
          pnl: open?.pnl ?? null,
          ticksElapsed,
        })
      : null;
  const pnl = open?.pnl ?? 0;
  const tpPct = progress ? Math.min(100, progress.progressToTp * 100) : 0;
  const openedFor = open ? Math.max(0, Math.floor((Date.now() - open.time) / 1000)) : 0;

  /*
   * Faixa do gráfico: com ordem aberta, as barreiras reais da entrada;
   * sem ordem, a faixa projetada à volta do preço atual (entrada ×
   * (1 ± growthRate)) — a faixa desenha-se sempre, nunca só em texto.
   * Escala do eixo Y: inclui SEMPRE o preço atual, o min/max da série e
   * as barreiras no mesmo frame, com folga curta — o preço nunca fica
   * fora da escala nem a linha mergulha abaixo do rótulo mínimo, e não
   * sobra espaço vazio excessivo acima da linha.
   */
  const band = barriers ?? (last ? accumulatorBarriers(last.quote, growthRate) : null);
  const bandProjected = barriers == null;
  const [yMin, yMax] = chartYDomain(
    [
      ...data.map((d) => d.quote),
      ...(band ? [band.low, band.high, band.entry] : []),
      ...(last ? [last.quote] : []),
    ],
    pip,
  );
  // Rótulos do eixo X: ~6 horários (tick/hora) ao longo da série.
  const xInterval = Math.max(0, Math.ceil(data.length / 6) - 1);

  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <TrendingUp className="size-4 text-primary" /> Gráfico do Acumulador
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {symbolName(bot.symbol)} · {bot.symbol} · últimos {view.length} ticks
          </p>
        </div>
        <span className="rounded-md bg-primary/15 px-2 py-1 text-xs font-semibold text-primary">
          IA analisa só: {bot.symbol}
        </span>
        <span className="rounded-md bg-success/15 px-2 py-1 text-xs font-semibold text-success">
          TP Stop: +US$ {bot.contractCfg.accuTakeProfit.toFixed(2)}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="mb-1 flex flex-wrap items-end gap-3">
          <div
            className={cn(
              "tabular text-4xl font-bold tracking-normal transition-colors",
              dir > 0 ? "text-success" : dir < 0 ? "text-destructive" : "text-foreground",
            )}
          >
            {last ? last.quote.toFixed(pip) : "—"}
          </div>
          <div
            className={cn(
              "mb-1 flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold",
              dir > 0
                ? "bg-success/15 text-success"
                : dir < 0
                  ? "bg-destructive/15 text-destructive"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {dir > 0 ? (
              <ArrowUpRight className="size-3.5" />
            ) : dir < 0 ? (
              <ArrowDownRight className="size-3.5" />
            ) : (
              <Minus className="size-3.5" />
            )}
            {last && prev ? (last.quote - prev.quote).toFixed(pip) : "0"}
          </div>
          {band && (
            <div className="mb-1 text-xs text-muted-foreground">
              {bandProjected ? "Faixa projetada" : "Faixa"} {band.low.toFixed(pip)} –{" "}
              {band.high.toFixed(pip)}
            </div>
          )}
        </div>

        <div className="h-56 w-full">
          {data.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="time"
                  interval={xInterval}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10, fontFamily: "var(--font-mono)", letterSpacing: 0 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  domain={[yMin, yMax]}
                  orientation="right"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10, fontFamily: "var(--font-mono)", letterSpacing: 0 }}
                  tickFormatter={(v: number) => v.toFixed(pip)}
                  tickCount={5}
                  width={64}
                  axisLine={false}
                  tickLine={false}
                  allowDataOverflow={false}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--popover)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                  labelFormatter={(label: string) => label}
                  formatter={(v: number) => [v.toFixed(pip), "Preço"]}
                />
                {band && (
                  <>
                    <ReferenceArea
                      y1={band.low}
                      y2={band.high}
                      fill="var(--primary)"
                      fillOpacity={0.07}
                      stroke="none"
                    />
                    <ReferenceLine
                      y={band.high}
                      stroke="var(--destructive)"
                      strokeDasharray="5 4"
                      label={{ value: bandProjected ? "Faixa ↑" : "Barreira ↑", position: "insideTopLeft", fontSize: 10, fill: "var(--destructive)" }}
                    />
                    <ReferenceLine
                      y={band.low}
                      stroke="var(--destructive)"
                      strokeDasharray="5 4"
                      label={{ value: bandProjected ? "Faixa ↓" : "Barreira ↓", position: "insideBottomLeft", fontSize: 10, fill: "var(--destructive)" }}
                    />
                    {barriers && (
                      <ReferenceLine
                        y={barriers.entry}
                        stroke="var(--primary)"
                        strokeDasharray="3 3"
                        label={{ value: "Entrada", position: "insideTopRight", fontSize: 10, fill: "var(--primary)" }}
                      />
                    )}
                    {last && (
                      <ReferenceLine
                        y={last.quote}
                        stroke="var(--foreground)"
                        strokeOpacity={0.35}
                        strokeDasharray="2 3"
                        label={{ value: "Atual", position: "insideBottomRight", fontSize: 10, fill: "var(--muted-foreground)" }}
                      />
                    )}
                  </>
                )}
                <Line
                  type="monotone"
                  dataKey="quote"
                  stroke="var(--primary)"
                  strokeWidth={2}
                  isAnimationActive={false}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">A receber ticks…</div>
          )}
        </div>

        {/* Ordem aberta do Acumulador — dentro do mesmo painel do gráfico. */}
        {open == null ? (
          <div className="rounded-xl border p-3 text-sm">
            <div className="font-semibold">Sem ordem aberta de Acumulador</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {bot.running
                ? (bot.lastSignal?.reason ?? "A aguardar faixa estreita para entrar…")
                : "Liga o bot para a Victoria IA analisar só este ativo e entrar quando a faixa estiver estreita."}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Crescimento {(growthRate * 100).toFixed(0)}% por tick · TP Stop +
              {bot.contractCfg.accuTakeProfit.toFixed(2)} USD · Margem Stop Loss -
              {bot.contractCfg.accuStopLoss.toFixed(3)} USD · se a faixa romper, perde-se o stake.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border p-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">ACUMULADOR aberto</span>
                  {bot.openPositionUpdatedAt != null && (
                    <span className="flex items-center gap-1.5 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                      <span className="relative flex size-2">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                        <span className="relative inline-flex size-2 rounded-full bg-success" />
                      </span>
                      AO VIVO
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  Aberta há {openedFor}s · {ticksElapsed} tick(s) dentro da faixa
                </div>
              </div>
              <span
                className={cn(
                  "tabular-nums text-3xl font-bold tracking-normal",
                  pnl > 0 ? "text-success" : pnl < 0 ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {pnl >= 0 ? "+" : ""}
                {pnl.toFixed(3)} USD
              </span>
            </div>

            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-muted-foreground">Valor investido</dt>
              <dd className="text-right tabular-nums">${open.stake.toFixed(2)}</dd>
              <dt className="text-muted-foreground">Preço de entrada</dt>
              <dd className="text-right tabular-nums">{entry != null ? entry.toFixed(pip) : "a aguardar…"}</dd>
              <dt className="text-muted-foreground">Crescimento por tick</dt>
              <dd className="text-right tabular-nums">{(growthRate * 100).toFixed(0)}%</dd>
              <dt className="text-muted-foreground">Crescimento acumulado</dt>
              <dd className={cn("text-right tabular-nums font-semibold", (progress?.growthPct ?? 0) >= 0 ? "text-success" : "text-destructive")}>
                {progress ? `${progress.growthPct >= 0 ? "+" : ""}${progress.growthPct.toFixed(2)}%` : "—"}
              </dd>
              <dt className="text-muted-foreground">Valor atual do contrato</dt>
              <dd className="text-right tabular-nums">
                {progress ? `$${progress.currentValue.toFixed(3)}` : "—"}
              </dd>
              <dt className="text-muted-foreground">Payout máximo (Deriv)</dt>
              <dd className="text-right tabular-nums">
                {open.maxPayout != null ? `$${open.maxPayout.toFixed(2)}` : "—"}
              </dd>
              <dt className="text-muted-foreground">TP Stop</dt>
              <dd className="text-right tabular-nums font-semibold text-success">
                +US$ {bot.contractCfg.accuTakeProfit.toFixed(2)}
              </dd>
              <dt className="text-muted-foreground">Margem Stop Loss</dt>
              <dd className="text-right tabular-nums">-{bot.contractCfg.accuStopLoss.toFixed(3)} USD</dd>
              <dt className="text-muted-foreground">Distância à barreira</dt>
              <dd
                className={cn(
                  "text-right tabular-nums font-semibold",
                  progress?.breached
                    ? "text-destructive"
                    : progress?.atRisk
                      ? "text-destructive"
                      : "text-success",
                )}
              >
                {progress
                  ? progress.breached
                    ? "FAIXA ROMPIDA"
                    : `${progress.distanceToBarrierPct.toFixed(0)}% da faixa (${progress.nearestBarrier === "low" ? "↓" : "↑"})`
                  : "—"}
              </dd>
            </dl>

            <div className="mt-3">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Progresso até ao take profit</span>
                <span className="tabular font-semibold text-foreground">{tpPct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full transition-all", pnl >= 0 ? "bg-success" : "bg-destructive")}
                  style={{ width: `${Math.min(100, Math.max(0, tpPct))}%` }}
                />
              </div>
            </div>

            {open.entryReason && (
              <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Motivo da IA: </span>
                {open.entryReason}
              </p>
            )}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          O Acumulador cresce {(growthRate * 100).toFixed(0)}% por tick enquanto o preço fica dentro da faixa.
          Se o preço tocar numa barreira, o contrato perde o stake — o bot só entra com a faixa estreita e a
          volatilidade estável ou a acalmar, e vende ao atingir o TP Stop (+
          {bot.contractCfg.accuTakeProfit.toFixed(2)} USD) ou a Margem Stop Loss (-
          {bot.contractCfg.accuStopLoss.toFixed(3)} USD).
        </p>
      </CardContent>
    </Card>
  );
}
