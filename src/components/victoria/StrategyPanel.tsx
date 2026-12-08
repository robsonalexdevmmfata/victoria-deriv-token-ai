import { BrainCircuit } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { OPERATION_MODES, operationModeLabel, type OperationMode } from "@/lib/bot/modes";
import { STRATEGIES, STRATEGIES_BY_MODE, contractLabel } from "@/lib/bot/strategies";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function StrategyPanel({ bot }: { bot: VictoriaBot }) {
  const sig = bot.lastSignal;
  const passes = sig?.contractType && sig.confidence >= bot.minConfidence;
  // Só as estratégias compatíveis com o tipo de contrato selecionado.
  const visible = STRATEGIES.filter((s) => STRATEGIES_BY_MODE[bot.contractMode].includes(s.id));
  // No Multiplicador e no Acumulador, os controlos de ticks não mandam em nada.
  const ticksIgnored = bot.contractMode === "multiplier" || bot.contractMode === "accumulator";
  // No Multiplicador a entrada é imediata: modo e confiança mínima não mandam em nada.
  const isMultiplier = bot.contractMode === "multiplier";
  const modeDef = OPERATION_MODES[bot.operationMode];

  return (
    <Card className="bg-card/80">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BrainCircuit className="size-4 text-primary" /> Estratégia e Filtro de IA
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
        {/* Modo de operação por confiança */}
        <div className="space-y-2" role="radiogroup" aria-label="Modo de operação">
          <div className="flex items-center justify-between">
            <Label>Modo de operação</Label>
            <span className="rounded-md bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">
              {operationModeLabel(bot.operationMode)} · {modeDef.min}–{modeDef.max}%
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(OPERATION_MODES) as OperationMode[]).map((m) => {
              const def = OPERATION_MODES[m];
              const active = bot.operationMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={bot.running || isMultiplier}
                  onClick={() => bot.setOperationMode(m)}
                  className={cn(
                    "min-w-0 rounded-xl border p-2 text-left transition-colors active:scale-[0.98] disabled:opacity-60 sm:p-2.5",
                    active ? "border-primary bg-primary/10" : "bg-background/40 hover:bg-accent",
                  )}
                >
                  <div className="text-[11px] font-bold leading-tight sm:text-sm">{def.label}</div>
                  <div className="tabular text-xs text-muted-foreground">
                    {def.min}–{def.max}%
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {isMultiplier
              ? "Sem efeito no Multiplicador — a entrada é imediata, sem análise nem confiança mínima."
              : modeDef.description}
          </p>
        </div>

        <div className="space-y-2" role="radiogroup" aria-label="Estratégia">
          {visible.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={bot.strategy === s.id}
              disabled={bot.running}
              onClick={() => bot.setStrategy(s.id)}
              className={cn(
                "w-full rounded-xl border p-3 text-left transition-colors active:scale-[0.99] disabled:opacity-60",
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
            min={modeDef.min}
            max={modeDef.max}
            step={1}
            value={[bot.minConfidence]}
            onValueChange={([v]) => v != null && bot.setMinConfidence(v)}
            disabled={isMultiplier}
            aria-label="Confiança mínima"
          />
          <p className="text-xs text-muted-foreground">
            {isMultiplier
              ? "Sem efeito no Multiplicador — a entrada é imediata, sem confiança mínima."
              : `Definido pelo modo ${operationModeLabel(bot.operationMode)} (${modeDef.min}–${modeDef.max}%): aplica-se à estratégia e à IA.`}
          </p>
        </div>

        <div className={cn("space-y-3", ticksIgnored && "opacity-60")}>
          <div className="flex items-center justify-between">
            <Label>Janela de análise</Label>
            <span className="tabular text-sm font-semibold text-primary">{bot.analysisWindow} ticks</span>
          </div>
          <Slider
            min={1}
            max={10}
            step={1}
            value={[bot.analysisWindow]}
            onValueChange={([v]) => v != null && bot.setAnalysisWindow(v)}
            disabled={bot.running || ticksIgnored}
            aria-label="Janela de análise"
          />
          {ticksIgnored && (
            <p className="text-xs text-muted-foreground">
              Desativado neste modo — {bot.contractMode === "multiplier"
                ? "a entrada é imediata, sem análise"
                : "o Acumulador usa faixa de preço, com lookback fixo"}.
            </p>
          )}
        </div>

        {isMultiplier ? (
          <div className="rounded-xl border border-success/50 bg-success/10 p-3">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-muted-foreground">
              <span>Entrada · Multiplicador</span>
              <span className="tabular font-bold text-success">IMEDIATA</span>
            </div>
            <div className="mt-1 text-sm font-semibold">MULTUP — abre logo</div>
            <div className="text-xs text-muted-foreground">
              Sem análise, sem pontuação, sem IA na entrada. A IA só acompanha a posição aberta.
            </div>
          </div>
        ) : (
          <div
            className={cn("rounded-xl border p-3", passes ? "border-success/50 bg-success/10" : "bg-background/40")}
          >
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-muted-foreground">
              <span>Sinal atual · {operationModeLabel(bot.operationMode)}</span>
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
        )}

        <AiConfirmBox bot={bot} />
      </CardContent>
    </Card>
  );
}

function AiConfirmBox({ bot }: { bot: VictoriaBot }) {
  const v = bot.lastAiVerdict;
  const approved = v && !v.failed && v.decision === v.asked && v.confidence >= bot.aiMinConfidence;
  const aiOffline = bot.aiOffline;
  const modeDef = OPERATION_MODES[bot.operationMode];
  // No Multiplicador a IA NÃO aprova entradas — só acompanha a posição aberta.
  const isMultiplier = bot.contractMode === "multiplier";
  return (
    <div className="space-y-3 rounded-xl border bg-background/40 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Confirmação por IA (Groq)</div>
          <div className="text-xs text-muted-foreground">
            {isMultiplier
              ? "No Multiplicador a IA só acompanha a posição aberta — a entrada é imediata, sem aprovação."
              : "A IA aprova ou recusa cada entrada antes da compra."}
          </div>
        </div>
        <Switch
          checked={bot.aiConfirm}
          onCheckedChange={bot.setAiConfirm}
          disabled={isMultiplier}
          aria-label="Confirmação por IA"
        />
      </div>

      {bot.aiConfirm && !isMultiplier && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Confiança mínima da IA</Label>
              <span className="tabular text-sm font-semibold text-primary">{bot.aiMinConfidence}%</span>
            </div>
            <Slider
              min={modeDef.min}
              max={modeDef.max}
              step={1}
              value={[bot.aiMinConfidence]}
              onValueChange={([x]) => x != null && bot.setAiMinConfidence(x)}
              aria-label="Confiança mínima da IA"
            />
            <p className="text-xs text-muted-foreground">
              Mesmo limite do modo {operationModeLabel(bot.operationMode)} ({modeDef.min}–{modeDef.max}%).
            </p>
          </div>

          {aiOffline && (
            <div className="rounded-lg border border-warning/50 bg-warning/10 p-2.5 text-xs">
              <div className="font-semibold text-warning">IA offline — operando só com sinal local</div>
              <div className="mt-0.5 text-muted-foreground">
                {v?.failed ? v.reason : "Chave da Groq não configurada"} — as entradas seguem o sinal
                local, sem veredito da IA.
              </div>
            </div>
          )}

          <div
            className={cn(
              "rounded-lg border p-2.5 text-xs",
              bot.aiThinking
                ? "border-primary/50"
                : approved
                  ? "border-success/50 bg-success/10"
                  : v?.failed
                    ? "border-warning/50 bg-warning/10"
                    : v
                      ? "border-destructive/40 bg-destructive/10"
                      : "",
            )}
          >
            <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Último veredito</span>
              {v && !v.failed && !bot.aiThinking && <span className="tabular">{v.confidence}%</span>}
            </div>
            <div className="mt-1 text-sm font-semibold">
              {bot.aiThinking
                ? "A analisar a entrada…"
                : v
                  ? approved
                    ? `Aprovado · ${contractLabel(v.asked)}`
                    : v.failed
                      ? "IA offline — sem veredito"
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
