import { ArrowRightLeft, CircleAlert, Info, XCircle } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

const STATUS_TONE: Record<string, string> = {
  "Em operação…": "border-success/50 bg-success/10 text-success",
  "IA a analisar…": "border-primary/50 bg-primary/10 text-primary",
  "À procura de sinal": "border-primary/50 bg-primary/10 text-primary",
  "A abrir ordem…": "border-success/50 bg-success/10 text-success",
  "Acompanhando posição": "border-success/50 bg-success/10 text-success",
  "Aguardando recuperação": "border-warning/50 bg-warning/10 text-warning",
  "Meta batida": "border-success/50 bg-success/10 text-success",
  "Perda do dia atingida": "border-destructive/50 bg-destructive/10 text-destructive",
  "Em pausa (cooldown)": "border-warning/50 bg-warning/10 text-warning",
  "Fora do horário": "border-warning/50 bg-warning/10 text-warning",
  "Dados defasados": "border-destructive/50 bg-destructive/10 text-destructive",
  Parado: "border-border bg-background/40 text-muted-foreground",
};

/**
 * Estado do bot + log de decisões: o utilizador vê em linguagem clara o
 * que o bot está a fazer e por que entrou (ou por que NÃO entrou) nas
 * últimas oportunidades.
 */
export function DecisionLog({ bot }: { bot: VictoriaBot }) {
  const last = bot.decisionLog[0];
  const tone = STATUS_TONE[bot.botStatus] ?? STATUS_TONE["Parado"];
  return (
    <Card className="bg-card/80">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">Estado e decisões</CardTitle>
        <span className={cn("rounded-full border px-3 py-1 text-xs font-bold", tone)}>{bot.botStatus}</span>
      </CardHeader>
      <CardContent className="space-y-3">
        {last && (
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Última decisão: </span>
            {last.reason}
          </p>
        )}
        {bot.pausedUntil != null && Date.now() < bot.pausedUntil && (
          <p className="rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-xs font-semibold text-warning">
            Em pausa após perdas seguidas — volta às{" "}
            {new Date(bot.pausedUntil).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}.
          </p>
        )}
        <div className="max-h-[220px] space-y-1.5 overflow-auto">
          {bot.decisionLog.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              Ainda sem decisões. Inicie o bot para ver aqui cada entrada e cada recusa.
            </p>
          ) : (
            bot.decisionLog.slice(0, 10).map((d) => (
              <div key={d.id} className="flex items-start gap-2 rounded-lg bg-background/40 px-3 py-2 text-xs">
                {d.kind === "entry" ? (
                  <ArrowRightLeft className="mt-0.5 size-3.5 shrink-0 text-success" />
                ) : d.kind === "skip" ? (
                  <XCircle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
                )}
                <span className="tabular shrink-0 text-muted-foreground">
                  {new Date(d.at).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
                <span className={cn(d.kind === "entry" ? "font-semibold" : "text-muted-foreground")}>
                  {d.reason}
                </span>
              </div>
            ))
          )}
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CircleAlert className="size-3.5" />
          {bot.contractMode === "multiplier"
            ? "No Multiplicador a entrada é imediata — sem análise. As travas de risco (stop, meta diária, horário) continuam ativas."
            : "O bot só entra com filtros OK + IA favorável + confiança dentro do modo escolhido."}
        </p>
      </CardContent>
    </Card>
  );
}
