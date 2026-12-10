/**
 * MarketWatchCard — Card de mercados não OTC (estilo corretora/Deriv).
 *
 * Um card com botão "+" para adicionar/carregar mercados não OTC
 * (Forex e cripto verificados na Deriv), com o gráfico do mercado
 * selecionado DENTRO do card e a lista a acompanhar (watchlist) com
 * mini-gráficos e temperatura por símbolo.
 *
 * Botões "Iniciar bot" / "Parar": ligam o OBSERVADOR — só análise e
 * observação, de 15 em 15 segundos, sem abrir ordens nestes mercados
 * (a operação aqui ainda não foi testada em demo).
 */

import { useMemo, useState } from "react";
import { Bot, Plus, Square, X } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FOREX_DURATIONS } from "@/lib/bot/forex";
import { chartYDomain } from "@/lib/bot/chart";
import { marketTemperature } from "@/lib/bot/market-temperature";
import { REAL_MARKETS, formatRealMarketCode, realMarketName } from "@/lib/bot/real-markets";
import { cn } from "@/lib/utils";
import type { RealMarkets, RealMarketTick } from "@/hooks/use-real-markets";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

/** Mini-gráfico (sparkline) em SVG puro — barato para a lista. */
function Sparkline({ ticks }: { ticks: RealMarketTick[] }) {
  const pts = ticks.slice(-30);
  if (pts.length < 2) return <span className="text-[10px] text-muted-foreground">sem dados</span>;
  const values = pts.map((t) => t.quote);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 72;
  const h = 24;
  const d = values
    .map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`)
    .join(" ");
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg width={w} height={h} className="shrink-0" aria-hidden>
      <polyline
        points={d}
        fill="none"
        stroke={up ? "var(--success)" : "var(--destructive)"}
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function MarketWatchCard({ bot, markets }: { bot: VictoriaBot; markets: RealMarkets }) {
  const [adding, setAdding] = useState(false);
  const stake = bot.risk.stake;
  const demoReady = bot.mode === "auth" && bot.env === "demo" && bot.status === "connected";

  const view = markets.ticks.slice(-120);
  const pip = view[view.length - 1]?.pipSize ?? 2;
  const last = view[view.length - 1];
  const prev = view[view.length - 2];
  const dir = last && prev ? Math.sign(last.quote - prev.quote) : 0;
  const data = useMemo(
    () =>
      view.map((t) => ({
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
      })),
    [view],
  );
  const [yMin, yMax] = chartYDomain([...data.map((d) => d.quote), ...(last ? [last.quote] : [])], pip);

  // Candidatos ao "+": mercados da lista curada + verificados na Deriv,
  // menos os que já estão na watchlist.
  const addCandidates = useMemo(() => {
    const inList = new Set(markets.watchlist);
    const curated = REAL_MARKETS.map((m) => ({ code: m.code, name: m.name, kind: m.kind }));
    const extra = markets.candidates.filter((c) => !REAL_MARKETS.some((m) => m.code === c.code));
    return [...curated, ...extra].filter((c) => !inList.has(c.code));
  }, [markets.watchlist, markets.candidates]);

  const selected = REAL_MARKETS.find((m) => m.code === markets.symbol);
  const selectedName = selected?.name ?? formatRealMarketCode(markets.symbol);

  return (
    <Card className="bg-card/80">
      <CardHeader className="space-y-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Bot className="size-4 text-primary" /> Mercados não OTC — a acompanhar
          </span>
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
            {markets.autoTrade ? "Forex Demo · automático" : "Só análise"}
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Forex: Sobe/Desce na Demo, após leitura do histórico M1 e aprovação da IA. Cripto: só análise.
          A Deriv pode recusar M1/M2/M5; nesse caso não é aberta uma ordem com outra duração.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch aria-label="Operar Forex na Demo" checked={markets.autoTrade}
              disabled={markets.observing || !demoReady} onCheckedChange={markets.setAutoTrade} />
            Operar Forex na Demo
          </label>
          <div role="group" aria-label="Duração da ordem Forex" className="flex items-center gap-1">
            {FOREX_DURATIONS.map((duration) => (
              <Button key={duration} type="button" size="sm" disabled={markets.observing}
                variant={markets.durationMin === duration ? "default" : "outline"}
                aria-pressed={markets.durationMin === duration} onClick={() => markets.setDurationMin(duration)}>
                M{duration}
              </Button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">Entrada US$ {stake.toFixed(2)} · sem aumento após perda</span>
        </div>
        {!demoReady && <p className="text-xs text-muted-foreground">Ligue a conta Demo para ativar as ordens Forex.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
            <Plus className="size-4" /> Adicionar mercado
          </Button>
          {markets.observing ? (
            <Button type="button" size="sm" variant="destructive" onClick={markets.stopObserving}>
              <Square className="size-4" /> Parar mercados
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={!markets.connected || (markets.autoTrade && !demoReady)} onClick={markets.startObserving}>
              <Bot className="size-4" /> {markets.autoTrade ? "Iniciar Forex Demo" : "Iniciar análise"}
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            {markets.readPhase === "reading" ? "A ler até 300 velas M1 de cada mercado…"
              : markets.observing ? "Histórico lido — a aguardar novas velas M1." : "Mercados parados."}
          </span>
        </div>
        {Object.entries(markets.historyErrors).map(([code, error]) => (
          <p key={code} role="alert" className="text-xs text-destructive">{realMarketName(code)}: {error}</p>
        ))}
        {adding && (
          <div className="rounded-lg border p-2">
            <div className="mb-1 text-xs font-semibold">Adicionar mercado não OTC</div>
            {addCandidates.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Todos os mercados disponíveis já estão na lista (máx. 6).
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {addCandidates.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      markets.addToWatchlist(c.code);
                      setAdding(false);
                    }}
                    className="rounded-md border px-2 py-1 text-xs font-semibold hover:border-primary/50"
                  >
                    + {c.name} <span className="text-muted-foreground">· {c.code}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1 text-[11px] text-muted-foreground">
              Só mercados verificados na Deriv (`active_symbols`). Ao adicionar, o mercado entra na
              lista e passa a ser acompanhado ao vivo.
            </p>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Gráfico do mercado selecionado — dentro do card. */}
        <div>
          <div className="mb-1 flex flex-wrap items-end gap-3">
            <div>
              <div className="text-xs text-muted-foreground">
                {selectedName} · {markets.symbol} · {markets.connected ? "ao vivo" : "a ligar…"}
              </div>
              <div
                className={cn(
                  "tabular text-3xl font-bold tracking-normal",
                  dir > 0 ? "text-success" : dir < 0 ? "text-destructive" : "text-foreground",
                )}
              >
                {last ? last.quote.toFixed(pip) : "—"}
              </div>
            </div>
            {(() => {
              const temp = marketTemperature(view.map((t) => t.quote));
              return temp ? (
                <span
                  className={cn(
                    "mb-1 rounded-md px-2 py-0.5 text-xs font-semibold",
                    temp.temperature === "Quente"
                      ? "bg-destructive/15 text-destructive"
                      : temp.temperature === "Frio"
                        ? "bg-primary/15 text-primary"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {temp.temperature} · RSI {temp.rsi14.toFixed(0)} · {temp.sentiment}
                </span>
              ) : null;
            })()}
          </div>
          <div className="h-44 w-full">
            {data.length > 1 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="time"
                    interval={Math.max(0, Math.ceil(data.length / 6) - 1)}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10, fontFamily: "var(--font-mono)" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    domain={[yMin, yMax]}
                    orientation="right"
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10, fontFamily: "var(--font-mono)" }}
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
              <div className="grid h-full place-items-center text-sm text-muted-foreground">
                A receber ticks de {selectedName}…
              </div>
            )}
          </div>
        </div>

        {/* Watchlist com mini-gráficos e temperatura. */}
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            A acompanhar ({markets.watchlist.length}/6)
          </div>
          <ul className="space-y-1.5">
            {markets.watchlist.map((code) => {
              const ticksFor = markets.watchTicks[code] ?? [];
              const lastTick = ticksFor[ticksFor.length - 1];
              const name = realMarketName(code);
              const temp = marketTemperature(ticksFor.map((t) => t.quote));
              const verified = markets.verified?.has(code) ?? false;
              return (
                <li
                  key={code}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2 py-1.5",
                    code === markets.symbol && "border-primary/60 bg-primary/5",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => markets.setSymbol(code)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold">
                        {name} <span className="font-normal text-muted-foreground">· {code}</span>
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {lastTick ? lastTick.quote.toFixed(lastTick.pipSize) : "—"}
                        {verified ? " · ✓ verificado" : " · a verificar…"}
                        {temp ? ` · ${temp.temperature} (${temp.sentiment})` : ""}
                      </span>
                    </span>
                  </button>
                  <Sparkline ticks={ticksFor} />
                  {code !== markets.symbol && (
                    <button
                      type="button"
                      aria-label={`Remover ${name}`}
                      onClick={() => markets.removeFromWatchlist(code)}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Toque num mercado para ver o gráfico dele neste card. O mercado selecionado não pode ser
            removido da lista.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
