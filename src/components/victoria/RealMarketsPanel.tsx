/**
 * RealMarketsPanel — Mercados reais (não OTC): Forex e cripto da Deriv.
 *
 * Seção SEPARADA do Acumulador/Multiplicador de Volatility: gráficos ao
 * vivo de EUR/USD, GBP/USD, USD/JPY, AUD/USD, BTC/USD, ETH/USD, ADA/USD
 * e SOL/USD, com indicadores (RSI, MACD, Médias Móveis, Bollinger) e
 * análise da IA — tudo com botões de toggle visíveis.
 *
 * NÃO OPERA: não há compra nem venda aqui — só análise. A operação
 * nestes mercados ainda não foi testada em demo, e o painel avisa isso.
 * Os valores de configuração mostrados (Take Profit, Stop Loss,
 * Stake/Aposta) são os valores de referência do Acumulador, para o
 * utilizador ver o que usaria se um dia operar aqui — não são ordens.
 */

import { useMemo, useState } from "react";
import { Globe2, LineChart as LineChartIcon } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { chartYDomain } from "@/lib/bot/chart";
import { computeIndicators, rsiLabel } from "@/lib/bot/indicators";
import { REAL_MARKETS, realMarketName } from "@/lib/bot/real-markets";
import { candleSignal, closedCandles } from "@/lib/bot/candle-signal";
import { type RealMarkets } from "@/hooks/use-real-markets";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

function Toggle({
  label,
  active,
  onToggle,
}: {
  label: string;
  active: boolean;
  onToggle: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium">
      <Switch checked={active} onCheckedChange={onToggle} aria-label={label} />
      {label}
    </label>
  );
}

export function RealMarketsPanel({ bot, markets }: { bot: VictoriaBot; markets: RealMarkets }) {
  const [showRsi, setShowRsi] = useState(true);
  const [showMacd, setShowMacd] = useState(true);
  const [showMa, setShowMa] = useState(true);
  const [showBollinger, setShowBollinger] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);

  const m1 = closedCandles(markets.candles[markets.symbol] ?? [], Math.floor(Date.now() / 1000));
  const chartTicks = m1.map((c) => ({ quote: c.close, epoch: c.epoch, pipSize: markets.ticks.at(-1)?.pipSize ?? 5 }));
  const closes = chartTicks.map((t) => t.quote);
  const indicators = useMemo(() => computeIndicators(closes), [closes]);
  const signal = candleSignal(m1);
  const analysis = aiEnabled && signal.indicators ? {
    direction: signal.direction === "CALL" ? "up" : signal.direction === "PUT" ? "down" : null,
    score: signal.confidence, classification: signal.wait ?? "Confluência M1",
    reasons: signal.reasons, indicators: signal.indicators,
  } : null;

  const view = chartTicks.slice(-120);
  const pip = view[view.length - 1]?.pipSize ?? 2;
  const last = view[view.length - 1];
  const prev = view[view.length - 2];
  const dir = last && prev ? Math.sign(last.quote - prev.quote) : 0;

  // Médias e Bollinger alinhadas por índice (só existem com dados suficientes).
  const series = useMemo(() => {
    const all = chartTicks;
    return view.map((t, i) => {
      const idx = all.length - view.length + i;
      const window20 = all.slice(Math.max(0, idx - 19), idx + 1).map((x) => x.quote);
      const window50 = all.slice(Math.max(0, idx - 49), idx + 1).map((x) => x.quote);
      const ma20 =
        window20.length >= 20 ? window20.reduce((a, b) => a + b, 0) / 20 : null;
      const ma50 =
        window50.length >= 50 ? window50.reduce((a, b) => a + b, 0) / 50 : null;
      let upper: number | null = null;
      let lower: number | null = null;
      if (window20.length >= 20) {
        const mean = ma20!;
        const sd = Math.sqrt(window20.reduce((a, b) => a + (b - mean) ** 2, 0) / 20);
        upper = mean + 2 * sd;
        lower = mean - 2 * sd;
      }
      return {
        i,
        quote: t.quote,
        ma20,
        ma50,
        upper,
        lower,
        time:
          t.epoch > 0
            ? new Date(t.epoch * 1000).toLocaleTimeString("pt-PT", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: false,
              })
            : "",
      };
    });
  }, [view, chartTicks]);

  const [yMin, yMax] = chartYDomain(
    [
      ...series.map((d) => d.quote),
      ...(showMa ? series.map((d) => d.ma20 ?? NaN).filter(Number.isFinite) : []),
      ...(showMa ? series.map((d) => d.ma50 ?? NaN).filter(Number.isFinite) : []),
      ...(showBollinger
        ? series.flatMap((d) => [d.upper ?? NaN, d.lower ?? NaN]).filter(Number.isFinite)
        : []),
      ...(last ? [last.quote] : []),
    ],
    pip,
  );
  const xInterval = Math.max(0, Math.ceil(series.length / 6) - 1);
  const selected = REAL_MARKETS.find((m) => m.code === markets.symbol);
  const isVerified = markets.verified?.has(markets.symbol) ?? false;

  return (
    <Card className="bg-card/80">
      <CardHeader className="space-y-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Globe2 className="size-4 text-primary" /> Mercados reais (não OTC) — Forex e cripto
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
            Indicadores M1 · velas fechadas
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Forex e cripto da Deriv · histórico de 1 minuto. Forex automático apenas na Demo;
          cripto apenas em análise. As durações dependem da disponibilidade na Deriv.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {REAL_MARKETS.map((m) => {
            const verified = markets.verified?.has(m.code) ?? false;
            const checking = markets.verification === "checking";
            return (
              <Button
                key={m.code}
                type="button"
                variant={markets.symbol === m.code ? "default" : "outline"}
                size="sm"
                onClick={() => markets.setSymbol(m.code)}
                className="h-auto flex-col items-start gap-0 px-2.5 py-1.5"
              >
                <span className="text-xs font-semibold">{m.name}</span>
                <span className="text-[10px] opacity-70">
                  {m.code} ·{" "}
                  {checking ? "a verificar…" : verified ? "✓ verificado na Deriv" : "não listado pela Deriv"}
                </span>
              </Button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          {markets.verification === "ok"
            ? `Símbolos confirmados ao vivo pela Deriv (active_symbols): ${markets.verified?.size ?? 0} ativos.`
            : markets.verification === "failed"
              ? "Não foi possível confirmar os símbolos na Deriv — a lista acima é a padrão; confirme no painel antes de usar."
              : "A confirmar os símbolos na Deriv (active_symbols)…"}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <div className="text-xs text-muted-foreground">
              {selected?.name ?? markets.symbol} · {markets.symbol} ·{" "}
              {markets.connected ? "ao vivo" : "a ligar…"}
              {markets.verification === "ok" && (isVerified ? " · ✓ verificado" : " · não listado pela Deriv")}
            </div>
            <div
              className={cn(
                "tabular text-4xl font-bold tracking-normal transition-colors",
                dir > 0 ? "text-success" : dir < 0 ? "text-destructive" : "text-foreground",
              )}
            >
              {last ? last.quote.toFixed(pip) : "—"}
            </div>
          </div>
          <div className="mb-1 flex flex-wrap gap-2">
            <Toggle label="RSI" active={showRsi} onToggle={setShowRsi} />
            <Toggle label="MACD" active={showMacd} onToggle={setShowMacd} />
            <Toggle label="Médias Móveis" active={showMa} onToggle={setShowMa} />
            <Toggle label="Bollinger" active={showBollinger} onToggle={setShowBollinger} />
            <Toggle label="IA" active={aiEnabled} onToggle={setAiEnabled} />
          </div>
        </div>

        <div className="h-56 w-full">
          {series.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
                  formatter={(v: number, name: string) => [v.toFixed(pip), name]}
                />
                {showBollinger && indicators.bollinger && (
                  <ReferenceArea
                    y1={indicators.bollinger.lower}
                    y2={indicators.bollinger.upper}
                    fill="var(--primary)"
                    fillOpacity={0.07}
                    stroke="none"
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="quote"
                  name={realMarketName(markets.symbol)}
                  stroke="var(--primary)"
                  strokeWidth={2}
                  isAnimationActive={false}
                  dot={false}
                />
                {showMa && (
                  <>
                    <Line
                      type="monotone"
                      dataKey="ma20"
                      name="Média 20"
                      stroke="var(--success)"
                      strokeWidth={1.5}
                      isAnimationActive={false}
                      dot={false}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="ma50"
                      name="Média 50"
                      stroke="var(--destructive)"
                      strokeWidth={1.5}
                      isAnimationActive={false}
                      dot={false}
                      connectNulls
                    />
                  </>
                )}
                {showBollinger && (
                  <>
                    <Line
                      type="monotone"
                      dataKey="upper"
                      name="Bollinger ↑"
                      stroke="var(--muted-foreground)"
                      strokeDasharray="4 3"
                      strokeWidth={1}
                      isAnimationActive={false}
                      dot={false}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="lower"
                      name="Bollinger ↓"
                      stroke="var(--muted-foreground)"
                      strokeDasharray="4 3"
                      strokeWidth={1}
                      isAnimationActive={false}
                      dot={false}
                      connectNulls
                    />
                  </>
                )}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">
              <span className="flex items-center gap-2">
                <LineChartIcon className="size-4" /> A receber velas M1 de {selected?.name ?? markets.symbol}…
              </span>
            </div>
          )}
        </div>

        {/* Leituras dos indicadores (só os ligados). */}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs md:grid-cols-4">
          {showRsi && (
            <>
              <dt className="text-muted-foreground">RSI 14</dt>
              <dd className="text-right tabular-nums font-semibold">
                {indicators.rsi14 != null
                  ? `${indicators.rsi14.toFixed(0)} (${rsiLabel(indicators.rsi14)})`
                  : "—"}
              </dd>
            </>
          )}
          {showMacd && (
            <>
              <dt className="text-muted-foreground">MACD (12/26/9)</dt>
              <dd className="text-right tabular-nums font-semibold">
                {indicators.macd != null
                  ? `linha ${indicators.macd.line.toFixed(4)} · sinal ${indicators.macd.signal.toFixed(4)} · hist. ${indicators.macd.histogram.toFixed(4)}`
                  : "—"}
              </dd>
            </>
          )}
          {showMa && (
            <>
              <dt className="text-muted-foreground">Médias Móveis (20 / 50)</dt>
              <dd className="text-right tabular-nums font-semibold">
                {indicators.ma20 != null ? indicators.ma20.toFixed(pip) : "—"} /{" "}
                {indicators.ma50 != null ? indicators.ma50.toFixed(pip) : "—"}
              </dd>
            </>
          )}
          {showBollinger && (
            <>
              <dt className="text-muted-foreground">Bollinger (20, 2σ)</dt>
              <dd className="text-right tabular-nums font-semibold">
                {indicators.bollinger != null
                  ? `${indicators.bollinger.lower.toFixed(pip)} – ${indicators.bollinger.upper.toFixed(pip)}`
                  : "—"}
              </dd>
            </>
          )}
        </dl>

        <dl className="grid grid-cols-2 gap-2 text-xs md:grid-cols-4">
          <dt className="text-muted-foreground">EMA 9 / 21 / 50 · M1</dt>
          <dd className="break-words font-semibold">{signal.indicators ? [signal.indicators.ema9, signal.indicators.ema21, signal.indicators.ema50].map((v) => v.toFixed(pip)).join(" / ") : "—"}</dd>
          <dt className="text-muted-foreground">Estocástico K / D</dt>
          <dd className="font-semibold">{signal.indicators ? `${signal.indicators.stochK.toFixed(0)} / ${signal.indicators.stochD.toFixed(0)}` : "—"}</dd>
          <dt className="text-muted-foreground">ADX 14</dt>
          <dd className="font-semibold">{signal.indicators?.adx.toFixed(1) ?? "—"}</dd>
          <dt className="text-muted-foreground">ATR 14</dt>
          <dd className="font-semibold">{signal.indicators?.atr.toFixed(pip) ?? "—"}</dd>
        </dl>

        {/* Confluência M1: a mesma leitura que qualifica as ordens. */}
        <div className="rounded-xl border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">Confluência M1 — {selected?.name ?? markets.symbol}</span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-semibold",
                aiEnabled ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
              )}
            >
              {aiEnabled ? "IA ligada" : "IA desligada"}
            </span>
          </div>
          {!aiEnabled ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Ative o toggle da IA para ver a análise deste mercado (direção, pontuação e classificação).
            </p>
          ) : analysis == null ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {signal.wait ?? `A ler o histórico M1 de ${selected?.name ?? markets.symbol}…`}
            </p>
          ) : (
            <>
              <p className="mt-1 text-sm">
                Direção:{" "}
                <strong>
                  {analysis.direction === "up"
                    ? "subida"
                    : analysis.direction === "down"
                      ? "descida"
                      : "sem direção"}
                </strong>{" "}
                · Pontuação <strong>{analysis.score}%</strong> · {analysis.classification}
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {analysis.reasons.map((r) => (
                  <li key={r}>• {r}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                {/*
                  RSI de fonte ÚNICA: o valor do painel (`computeIndicators`)
                  e o da IA (`scoreMarket`) são a mesma função sobre os
                  mesmos ticks — mas eram calculados em separado e os dois
                  números podiam divergir no ecrã. Aqui mostra-se sempre o
                  RSI do painel, para os dois nunca discordarem.
                */}
                RSI 14: {indicators.rsi14 != null ? indicators.rsi14.toFixed(0) : "—"} · EMA 9/21:{" "}
                {analysis.indicators.ema9.toFixed(pip)} / {analysis.indicators.ema21.toFixed(pip)} · Confluência
                {" "}{signal.votesUp} sobe / {signal.votesDown} desce (mínimo 5 de 6)
              </p>
            </>
          )}
        </div>

        {/* Valores de configuração (referência do Acumulador — não são ordens aqui). */}
        <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          Forex Demo: entrada US$ {bot.risk.stake.toFixed(2)} · vencimento M{markets.durationMin}.
          O take profit do Acumulador não se aplica a estas ordens. Nenhuma estratégia garante lucro.
        </p>
      </CardContent>
    </Card>
  );
}
