import { BrainCircuit } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { STRATEGIES, STRATEGIES_BY_MODE, contractLabel } from "@/lib/bot/strategies";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function StrategyPanel({ bot }: { bot: VictoriaBot }) {
  const sig = bot.lastSignal;
  const passes = sig?.contractType && sig.confidence >= bot.minConfidence;
  // Só as estratégias compatíveis com o tipo de contrato selecionado.
  const visible = STRATEGIES.filter((s) => STRATEGIES_BY_MODE[bot.contractMode].includes(s.id));

  return (
    <Card className="bg-card/80">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BrainCircuit className="size-4 text-primary" /> Estratégia e Filtro de IA
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2" role="radiogroup" aria-label="Estratégia">
          {visible.map((s) => (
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
        <p className="text-xs text-muted-foreground">
          Estratégias disponíveis para o tipo de contrato atual. Mude o tipo de contrato no painel
          “Tipo de Contrato” para ver outras estratégias.
        </p>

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

        <AiConfirmBox bot={bot} />
      </CardContent>
    </Card>
  );
}

function AiConfirmBox({ bot }: { bot: VictoriaBot }) {
  const v = bot.lastAiVerdict;
  const approved = v && !v.failed && v.decision === v.asked && v.confidence >= bot.aiMinConfidence;
  return (
    <div className="space-y-3 rounded-xl border bg-background/40 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Confirmação por IA (Groq)</div>
          <div className="text-xs text-muted-foreground">A IA aprova ou recusa cada entrada antes da compra.</div>
        </div>
        <Switch checked={bot.aiConfirm} onCheckedChange={bot.setAiConfirm} aria-label="Confirmação por IA" />
      </div>

      {bot.aiConfirm && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Confiança mínima da IA</Label>
              <span className="tabular text-sm font-semibold text-primary">{bot.aiMinConfidence}%</span>
            </div>
            <Slider
              min={50}
              max={95}
              step={1}
              value={[bot.aiMinConfidence]}
              onValueChange={([x]) => x != null && bot.setAiMinConfidence(x)}
              aria-label="Confiança mínima da IA"
            />
          </div>

          <div
            className={cn(
              "rounded-lg border p-2.5 text-xs",
              bot.aiThinking
                ? "border-primary/50"
                : approved
                  ? "border-success/50 bg-success/10"
                  : v
                    ? "border-destructive/40 bg-destructive/10"
                    : "",
            )}
          >
            <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Último veredito</span>
              {v && !bot.aiThinking && <span className="tabular">{v.confidence}%</span>}
            </div>
            <div className="mt-1 text-sm font-semibold">
              {bot.aiThinking
                ? "A analisar a entrada…"
                : v
                  ? approved
                    ? `Aprovado · ${contractLabel(v.asked)}`
                    : `Recusado${v.decision !== "SKIP" && v.decision !== v.asked ? ` · preferia ${contractLabel(v.decision)}` : ""}`
                  : "Ainda sem pedidos"}
            </div>
            {v && !bot.aiThinking && <div className="text-muted-foreground">{v.reason}</div>}
          </div>
        </>
      )}
    </div>
  );
}
