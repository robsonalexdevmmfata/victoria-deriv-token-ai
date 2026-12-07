import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { digitFrequency, lastDigit } from "@/lib/bot/digits";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function DigitPanel({ bot }: { bot: VictoriaBot }) {
  const recent = bot.ticks.slice(-100);
  const digits = recent.map((t) => lastDigit(t.quote, t.pipSize));
  const freq = digitFrequency(digits);
  const current = digits[digits.length - 1];
  const max = Math.max(...freq, 1);
  const even = digits.filter((d) => d % 2 === 0).length;
  const evenPct = digits.length ? (even / digits.length) * 100 : 0;

  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div className="min-w-0">
          <CardTitle className="text-base">Análise do último dígito</CardTitle>
          <p className="text-xs text-muted-foreground">Frequência nos últimos {digits.length} ticks</p>
        </div>
        <div className="tabular flex gap-2 text-xs">
          <span className="rounded-md bg-primary/15 px-2 py-1 text-primary">Par {evenPct.toFixed(0)}%</span>
          <span className="rounded-md bg-muted px-2 py-1">Ímpar {(digits.length ? 100 - evenPct : 0).toFixed(0)}%</span>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid h-40 grid-cols-10 items-end gap-1 sm:gap-1.5">
          {freq.map((f, d) => (
            <div key={d} className="flex h-full flex-col items-center justify-end gap-1">
              <span className="tabular text-[10px] text-muted-foreground">{f.toFixed(0)}%</span>
              <div
                className={cn(
                  "w-full rounded-t-md transition-all duration-300",
                  d === current ? "bg-primary shadow-glow" : f === max ? "bg-success/70" : "bg-secondary",
                )}
                style={{ height: `${Math.max(4, (f / max) * 100)}%` }}
              />
              <span
                className={cn(
                  "tabular grid size-5 place-items-center rounded-md text-xs font-bold sm:size-6",
                  d === current ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                )}
              >
                {d}
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
