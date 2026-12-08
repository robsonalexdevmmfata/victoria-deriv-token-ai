import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { RiskConfig } from "@/lib/bot/risk";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function RiskPanel(props: {
  risk: RiskConfig;
  onChange: (r: RiskConfig) => void;
  running: boolean;
}) {
  const { risk, onChange, running } = props;
  const set = (patch: Partial<RiskConfig>) => onChange({ ...risk, ...patch });
  /** Limpa um campo opcional (vazio = sem limite/meta) sem atribuir undefined. */
  const clear = (key: "maxStake" | "dailyProfitGoal" | "dailyLossLimit") => {
    const next = { ...risk };
    delete next[key];
    onChange(next);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Gestão de Risco</CardTitle>
        <CardDescription>
          As travas de segurança param o bot antes que uma sequência má leve a sessão inteira. Nenhuma
          configuração garante lucro.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="stake">Entrada (USD)</Label>
            <input
              id="stake"
              type="number"
              inputMode="decimal"
              min={1}
              step={0.5}
              value={risk.stake}
              onChange={(e) => set({ stake: Number(e.target.value) || 1 })}
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
            <p className="text-xs text-muted-foreground">Mínimo 1 USD.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="maxStake">Entrada máxima (USD)</Label>
            <input
              id="maxStake"
              type="number"
              inputMode="decimal"
              min={1}
              step={0.5}
              value={risk.maxStake ?? ""}
              onChange={(e) => (e.target.value === "" ? clear("maxStake") : set({ maxStake: Number(e.target.value) }))}
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
            <p className="text-xs text-muted-foreground">Teto do Martingale.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="takeProfit">Meta de Lucro (USD)</Label>
            <input
              id="takeProfit"
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={risk.takeProfit}
              onChange={(e) => set({ takeProfit: Number(e.target.value) || 0 })}
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="stopLoss">Limite de Perda (USD)</Label>
            <input
              id="stopLoss"
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={risk.stopLoss}
              onChange={(e) => set({ stopLoss: Number(e.target.value) || 0 })}
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dailyProfitGoal">Meta diária de lucro (USD)</Label>
            <input
              id="dailyProfitGoal"
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={risk.dailyProfitGoal ?? ""}
              onChange={(e) =>
                e.target.value === "" ? clear("dailyProfitGoal") : set({ dailyProfitGoal: Number(e.target.value) })
              }
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
            <p className="text-xs text-muted-foreground">O bot para o dia ao atingir. Vazio = sem meta.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dailyLossLimit">Perda máxima do dia (USD)</Label>
            <input
              id="dailyLossLimit"
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={risk.dailyLossLimit ?? ""}
              onChange={(e) =>
                e.target.value === "" ? clear("dailyLossLimit") : set({ dailyLossLimit: Number(e.target.value) })
              }
              disabled={running}
              className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
            />
            <p className="text-xs text-muted-foreground">O bot para o dia ao atingir. Vazio = sem limite.</p>
          </div>
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Label htmlFor="maxLosses">Pausa após perdas seguidas</Label>
            <p className="text-xs text-muted-foreground">
              O bot faz uma pausa e retoma sozinho. A perda máxima do dia continua a ser a trava final.
            </p>
          </div>
          <input
            id="maxLosses"
            type="number"
            inputMode="numeric"
            min={1}
            max={10}
            value={risk.maxConsecutiveLosses}
            onChange={(e) => set({ maxConsecutiveLosses: Number(e.target.value) || 3 })}
            disabled={running}
            className="h-11 w-20 shrink-0 rounded-md border bg-background px-3 text-base text-center sm:h-9 sm:text-sm"
          />
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Label htmlFor="lossCooldown">Duração da pausa (minutos)</Label>
            <p className="text-xs text-muted-foreground">Tempo de pausa após as perdas seguidas.</p>
          </div>
          <input
            id="lossCooldown"
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            value={risk.lossCooldownMinutes ?? 10}
            onChange={(e) => set({ lossCooldownMinutes: Number(e.target.value) || 10 })}
            disabled={running}
            className="h-11 w-20 shrink-0 rounded-md border bg-background px-3 text-base text-center sm:h-9 sm:text-sm"
          />
        </div>

        <div className="flex items-center justify-between">
          <div>
            <Label htmlFor="martingale">Martingale</Label>
            <p className="text-xs text-muted-foreground">
              Dobra a entrada após cada perda (até à entrada máxima). Aumenta o risco.
            </p>
          </div>
          <Switch id="martingale" checked={risk.martingaleEnabled} onCheckedChange={(v) => set({ martingaleEnabled: v })} disabled={running} />
        </div>

        {risk.martingaleEnabled && (
          <div className="space-y-3 rounded-xl border border-warning/50 bg-warning/10 p-3">
            <p className="text-xs font-semibold text-warning">
              ⚠️ Martingale ligado: a entrada cresce após cada perda. É a forma mais rápida de perder a conta —
              mantenha o teto baixo e a perda máxima do dia apertada.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="martingaleMult">Multiplicador Martingale</Label>
              <input
                id="martingaleMult"
                type="number"
                inputMode="decimal"
                min={1.1}
                max={5}
                step={0.1}
                value={risk.martingaleMultiplier}
                onChange={(e) => set({ martingaleMultiplier: Number(e.target.value) || 2 })}
                disabled={running}
                className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
              />
            </div>
          </div>
        )}

        <div className="border-t pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <Label htmlFor="schedule">Horário de operação</Label>
              <p className="text-xs text-muted-foreground">O bot só abre operações dentro desta janela.</p>
            </div>
            <Switch id="schedule" checked={risk.scheduleEnabled ?? false} onCheckedChange={(v) => set({ scheduleEnabled: v })} disabled={running} />
          </div>
          {risk.scheduleEnabled && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="scheduleStart">Início</Label>
                <input
                  id="scheduleStart"
                  type="time"
                  value={risk.scheduleStart ?? "09:00"}
                  onChange={(e) => set({ scheduleStart: e.target.value })}
                  disabled={running}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="scheduleEnd">Fim</Label>
                <input
                  id="scheduleEnd"
                  type="time"
                  value={risk.scheduleEnd ?? "17:00"}
                  onChange={(e) => set({ scheduleEnd: e.target.value })}
                  disabled={running}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                Janelas que cruzam a meia-noite (ex.: 22:00–02:00) também funcionam. Hora local do navegador.
              </p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
