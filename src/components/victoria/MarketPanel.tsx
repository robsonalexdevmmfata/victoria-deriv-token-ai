import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SYNTHETIC_SYMBOLS } from "@/lib/deriv/symbols";
import { chartYDomain } from "@/lib/bot/chart";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function MarketPanel({ bot }: { bot: VictoriaBot }) {
  const view = bot.ticks.slice(-50);
  const last = view[view.length - 1];
  const prev = view[view.length - 2];
  const dir = last && prev ? Math.sign(last.quote - prev.quote) : 0;
  const pip = last?.pipSize ?? 2;
  const data = view.map((t, i) => ({
    i,
    quote: t.quote,
    up: i > 0 ? t.quote >= view[i - 1]!.quote : true,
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
  // Escala do eixo Y: inclui SEMPRE o preço atual e o min/max da série no
  // mesmo frame, com folga curta — o preço nunca fica fora da escala.
  const [yMin, yMax] = chartYDomain(
    [...data.map((d) => d.quote), ...(last ? [last.quote] : [])],
    pip,
  );
  // Rótulos do eixo X: ~6 horários (tick/hora) ao longo da série.
  const xInterval = Math.max(0, Math.ceil(data.length / 6) - 1);

  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Mercado em direto</CardTitle>
          <p className="text-xs text-muted-foreground">Últimos {view.length} ticks</p>
        </div>
        <Select value={bot.symbol} onValueChange={bot.setSymbol} disabled={bot.running}>
          <SelectTrigger className="w-full sm:w-[240px]" aria-label="Ativo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SYNTHETIC_SYMBOLS.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name} <span className="tabular text-muted-foreground">· {s.code}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent>
        <div className="mb-3 flex flex-wrap items-end gap-3">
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
              dir > 0 ? "bg-success/15 text-success" : dir < 0 ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground",
            )}
          >
            {dir > 0 ? <ArrowUpRight className="size-3.5" /> : dir < 0 ? <ArrowDownRight className="size-3.5" /> : <Minus className="size-3.5" />}
            {last && prev ? (last.quote - prev.quote).toFixed(pip) : "0"}
          </div>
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
                <Line
                  type="monotone"
                  dataKey="quote"
                  stroke="var(--primary)"
                  strokeWidth={2}
                  isAnimationActive={false}
                  dot={(props: { cx?: number; cy?: number; index?: number; payload?: { up: boolean } }) => (
                    <circle
                      key={props.index}
                      cx={props.cx}
                      cy={props.cy}
                      r={2.5}
                      fill={props.payload?.up ? "var(--success)" : "var(--destructive)"}
                      stroke="none"
                    />
                  )}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">A receber ticks…</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
