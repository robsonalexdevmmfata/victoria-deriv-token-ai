import { AlertTriangle, ShieldCheck } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { RiskConfig } from "@/lib/bot/risk";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

const FIELDS: { key: keyof RiskConfig; label: string; step: number; min: number; suffix: string }[] = [
  { key: "stake", label: "Entrada inicial", step: 0.01, min: 0.35, suffix: "USD" },
  { key: "takeProfit", label: "Meta de lucro (TP)", step: 0.5, min: 0, suffix: "USD" },
  { key: "stopLoss", label: "Limite de perda (SL)", step: 0.5, min: 0, suffix: "USD" },
  { key: "maxConsecutiveLosses", label: "Perdas seguidas máx.", step: 1, min: 1, suffix: "×" },
];

export function RiskPanel({ bot }: { bot: VictoriaBot }) {
  const { risk, setRisk, running } = bot;
  const update = (key: keyof RiskConfig, value: number | boolean) => setRisk({ ...risk, [key]: value });

  return (
    <Card className="bg-card/80">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-primary" /> Gestão de risco
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label htmlFor={`risk-${f.key}`} className="text-xs">
                {f.label}
              </Label>
              <div className="relative">
                <Input
                  id={`risk-${f.key}`}
                  type="number"
                  inputMode="decimal"
                  step={f.step}
                  min={f.min}
                  disabled={running}
                  value={Number.isFinite(risk[f.key] as number) ? (risk[f.key] as number) : ""}
                  onChange={(e) => update(f.key, e.target.value === "" ? NaN : Number(e.target.value))}
                  className="tabular pr-12"
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                  {f.suffix}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border bg-background/40 p-3">
          <div className="flex items-center justify-between">
            <Label htmlFor="martingale" className="text-sm">
              Martingale
            </Label>
            <Switch
              id="martingale"
              checked={risk.martingaleEnabled}
              disabled={running}
              onCheckedChange={(v) => update("martingaleEnabled", v)}
            />
          </div>
          {risk.martingaleEnabled && (
            <div className="mt-3 space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs text-warning">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <p>
                  <strong>Atenção:</strong> o Martingale multiplica a entrada após cada perda. Uma sequência de perdas
                  pode esgotar o saldo muito depressa. O bot para antes de qualquer entrada que ultrapasse o Stop Loss.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mg-mult" className="text-xs">
                  Multiplicador
                </Label>
                <Input
                  id="mg-mult"
                  type="number"
                  step={0.1}
                  min={1.1}
                  disabled={running}
                  value={Number.isFinite(risk.martingaleMultiplier) ? risk.martingaleMultiplier : ""}
                  onChange={(e) =>
                    update("martingaleMultiplier", e.target.value === "" ? NaN : Number(e.target.value))
                  }
                  className="tabular"
                />
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
