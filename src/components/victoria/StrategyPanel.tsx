import { BrainCircuit } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { STRATEGIES, contractLabel } from "@/lib/bot/strategies";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function StrategyPanel({ bot }: { bot: VictoriaBot }) {
  const sig = bot.lastSignal;
  const passes = sig?.contractType && sig.confidence >= bot.minConfidence;

  return (
    <Card className="bg-card/80">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BrainCircuit className="size-4 text-primary" /> Estratégia e Filtro de IA
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2" role="radiogroup" aria-label="Estratégia">
          {STRATEGIES.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={bot.strategy === s.id}
              disabled={bot.running}
              onClick={() => bot.setStrategy(s.id)}
              className={cn(
                "w-full rounded-xl border p-3 text-left transition-colors disabled:opacity-60",
                bot.strategy === s.id ? "border-primary bg-primary/10" : "bg-background/40 hover:bg-accent",
              )}
            >
              <div className="text-sm font-semibold">{s.name}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{s.description}</div>
            </button>
          ))}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label>Confiança mínima</Label>
            <span className="tabular text-sm font-semibold text-primary">{bot.minConfidence}%</span>
          </div>
          <Slider
            min={50}
            max={95}
            step={1}
            value={[bot.minConfidence]}
            onValueChange={([v]) => v != null && bot.setMinConfidence(v)}
            aria-label="Confiança mínima"
          />
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label>Janela de análise</Label>
            <span className="tabular text-sm font-semibold text-primary">{bot.analysisWindow} ticks</span>
          </div>
          <Slider
            min={10}
            max={100}
            step={5}
            value={[bot.analysisWindow]}
            onValueChange={([v]) => v != null && bot.setAnalysisWindow(v)}
            disabled={bot.running}
            aria-label="Janela de análise"
          />
        </div>

        <div className={cn("rounded-xl border p-3", passes ? "border-success/50 bg-success/10" : "bg-background/40")}>
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-muted-foreground">
            <span>Sinal atual</span>
            <span className={cn("tabular font-bold", passes ? "text-success" : "text-muted-foreground")}>
              {sig ? `${sig.confidence}%` : "—"}
            </span>
          </div>
          <div className="mt-1 text-sm font-semibold">
            {sig?.contractType ? contractLabel(sig.contractType) : "Sem entrada"}
            {sig?.contractType && !passes && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">abaixo do limite</span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">{sig?.reason ?? "A aguardar dados…"}</div>
        </div>
      </CardContent>
    </Card>
  );
}
