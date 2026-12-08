import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  ACCU_BARRIER_PCT_BY_SYMBOL,
  ACCU_MAX_TICKS_BY_GROWTH,
  accumulatorBarrierSpec,
  DEFAULT_ACCU_GROWTH_RATE,
} from "@/lib/bot/accumulator";
import {
  CANCELLATION_OPTIONS,
  CONTRACT_MODES,
  contractModeLabel,
  GROWTH_RATES,
  MULTIPLIERS,
  type ContractConfig,
  type ContractMode,
} from "@/lib/bot/contracts";
import type { StrategyId } from "@/lib/bot/strategies";
import { strategyLabel } from "@/lib/bot/strategies";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ContractPanel(props: {
  mode: ContractMode;
  onModeChange: (m: ContractMode) => void;
  cfg: ContractConfig;
  onChange: (c: ContractConfig) => void;
  running: boolean;
  strategy: StrategyId;
  /** Multiplicadores válidos do símbolo atual (lista da Deriv; fallback estático). */
  multipliers?: readonly number[];
  /** Símbolo atual do Acumulador (para a tabela de barreiras por taxa). */
  symbol?: string;
  /** Valor apostado por ordem (só para exibir — a taxa não o muda). */
  stake?: number;
}) {
  const { mode, onModeChange, cfg, onChange, running, strategy, multipliers = MULTIPLIERS, symbol, stake } = props;
  const disabled = running;

  const set = (patch: Partial<ContractConfig>) => onChange({ ...cfg, ...patch });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          Tipo de Contrato
          <Badge variant="secondary">{contractModeLabel(mode)}</Badge>
        </CardTitle>
        <CardDescription>
          Escolhe como o bot entra no mercado. Rise/Fall e Dígito têm vencimento em ticks; Acumulador e
          Multiplicador não têm vencimento — fecham no take profit/stop loss ou por venda antecipada.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {CONTRACT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={disabled}
              onClick={() => onModeChange(m.id)}
              className={cn(
                "flex flex-col rounded-lg border p-3 text-left transition-colors active:scale-[0.98]",
                mode === m.id
                  ? "border-primary bg-primary/10"
                  : "border-border hover:border-primary/50",
                disabled && "opacity-50",
              )}
            >
              <div className="font-medium text-sm">{m.name}</div>
              <div className="text-xs text-muted-foreground mt-1 flex-1">{m.description}</div>
            </button>
          ))}
        </div>

        {/* Acumulador: o gráfico próprio abre quando se clica no modo. */}
        {mode === "accumulator" && (
          <p className="rounded-lg border border-primary/40 bg-primary/10 p-3 text-xs text-foreground">
            <span className="font-semibold">Gráfico do Acumulador ativo:</span> ao selecionar este modo, o
            gráfico de mercado passa a ser o gráfico do Acumulador — preço, faixa (barreiras) e a ordem
            aberta, tudo no mesmo painel. A IA analisa só o ativo selecionado, sem varrer os outros
            Volatility.
          </p>
        )}

        {/* Duração em ticks: Rise/Fall */}
        {mode === "rise_fall" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="tickDuration">Duração em ticks</Label>
              <span className="text-sm font-medium tabular-nums">{cfg.tickDuration} tick(s)</span>
            </div>
            <Slider
              id="tickDuration"
              min={1}
              max={10}
              step={1}
              value={[cfg.tickDuration]}
              onValueChange={(v) => set({ tickDuration: v[0] ?? 5 })}
              disabled={disabled}
            />
            <p className="text-xs text-muted-foreground">
              Disponível em todos os índices de volatilidade (1–10 ticks). Durações curtas reagem mais rápido —
              e também erram mais rápido.
            </p>
          </div>
        )}

        {/* Duração em ticks desativada: Acumulador e Multiplicador não têm vencimento. */}
        {(mode === "multiplier" || mode === "accumulator") && (
          <div className="space-y-2 opacity-60">
            <div className="flex items-center justify-between">
              <Label htmlFor="tickDurationDisabled">Duração em ticks</Label>
              <span className="text-sm font-medium tabular-nums">Sem vencimento</span>
            </div>
            <Slider id="tickDurationDisabled" min={1} max={10} step={1} value={[cfg.tickDuration]} disabled />
            <p className="text-xs text-muted-foreground">
              Desativado neste modo — o contrato não tem vencimento e a duração em ticks é ignorada.
            </p>
          </div>
        )}

        {/* Multiplicador */}
        {mode === "multiplier" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="multiplier">Multiplicador</Label>
                <span className="text-sm font-medium tabular-nums">×{cfg.multiplier}</span>
              </div>
              <Slider
                id="multiplier"
                min={0}
                max={multipliers.length - 1}
                step={1}
                value={[Math.max(0, multipliers.indexOf(cfg.multiplier))]}
                onValueChange={(v) => set({ multiplier: multipliers[v[0] ?? 0] ?? multipliers[multipliers.length - 1] ?? 400 })}
                disabled={disabled}
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                {multipliers.map((m) => (
                  <span key={m}>×{m}</span>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="multTakeProfit">Take Profit (USD)</Label>
                <input
                  id="multTakeProfit"
                  type="number"
                  inputMode="decimal"
                  min={0.001}
                  step={0.001}
                  value={cfg.multTakeProfit}
                  onChange={(e) => set({ multTakeProfit: Number(e.target.value) || 0.002 })}
                  disabled={disabled}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Vende quando o lucro atingir este valor. Padrão 0,002 (0,20 centavos).
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="multStopLoss">Stop Loss (USD)</Label>
                <input
                  id="multStopLoss"
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  step={0.05}
                  value={cfg.multStopLoss}
                  onChange={(e) => set({ multStopLoss: Number(e.target.value) || 0.5 })}
                  disabled={disabled}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
                <p className="text-xs text-muted-foreground">Vende quando a perda atingir este valor.</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cancellation">Cancelamento (opcional)</Label>
              <select
                id="cancellation"
                value={cfg.cancellation ?? ""}
                onChange={(e) => set({ cancellation: (e.target.value || null) as ContractConfig["cancellation"] })}
                disabled={disabled}
                className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
              >
                {CANCELLATION_OPTIONS.map((o) => (
                  <option key={o.value ?? "none"} value={o.value ?? ""}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Permite cancelar o contrato sem perda (só dentro do prazo). A Deriv cobra uma taxa por isso.
              </p>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="earlySell">Venda antecipada automática</Label>
                <p className="text-xs text-muted-foreground">Vende ao atingir o Take Profit ou o Stop Loss.</p>
              </div>
              <Switch id="earlySell" checked={cfg.earlySell} onCheckedChange={(v) => set({ earlySell: v })} disabled={disabled} />
            </div>
            <div className="rounded-md border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label htmlFor="multTrailingEnabled">Trailing stop (proteger o lucro)</Label>
                  <p className="text-xs text-muted-foreground">
                    Quando o lucro cresce, o piso de saída sobe junto; se o lucro recuar do pico, vende.
                  </p>
                </div>
                <Switch
                  id="multTrailingEnabled"
                  checked={cfg.multTrailingEnabled}
                  onCheckedChange={(v) => set({ multTrailingEnabled: v })}
                  disabled={disabled}
                />
              </div>
              {cfg.multTrailingEnabled && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="multTrailingTrigger">Ativar a partir de (USD)</Label>
                    <input
                      id="multTrailingTrigger"
                      type="number"
                      inputMode="decimal"
                      min={0.001}
                      step={0.001}
                      value={cfg.multTrailingTrigger}
                      onChange={(e) => set({ multTrailingTrigger: Number(e.target.value) || 0.002 })}
                      disabled={disabled}
                      className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="multTrailingGiveback">Devolver até (USD)</Label>
                    <input
                      id="multTrailingGiveback"
                      type="number"
                      inputMode="decimal"
                      min={0.001}
                      step={0.001}
                      value={cfg.multTrailingGiveback}
                      onChange={(e) => set({ multTrailingGiveback: Number(e.target.value) || 0.001 })}
                      disabled={disabled}
                      className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                    />
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                No negativo o bot aguarda a recuperação; o Stop Loss de {cfg.multStopLoss.toFixed(2)} protege o capital. No Multiplicador
                o bot só abre para cima (MULTUP) — a IA gere a entrada e o fecho.
              </p>
            </div>
          </div>
        )}

        {/* Acumulador */}
        {mode === "accumulator" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="growthRate">Taxa de crescimento</Label>
                <span className="text-sm font-medium tabular-nums">{(cfg.growthRate * 100).toFixed(0)}% por tick</span>
              </div>
              <Slider
                id="growthRate"
                min={0}
                max={GROWTH_RATES.length - 1}
                step={1}
                value={[Math.max(0, GROWTH_RATES.indexOf(cfg.growthRate as (typeof GROWTH_RATES)[number]))]}
                onValueChange={(v) => set({ growthRate: GROWTH_RATES[(v[0] ?? 0) as 0 | 1 | 2 | 3 | 4] ?? DEFAULT_ACCU_GROWTH_RATE })}
                disabled={disabled}
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                {GROWTH_RATES.map((g) => (
                  <span key={g}>{(g * 100).toFixed(0)}%</span>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Quanto maior a taxa, mais estreita é a faixa — e mais fácil é romper e perder o stake.
                A taxa NÃO muda o valor apostado{stake != null ? ` (stake US$ ${stake.toFixed(2)})` : ""} —
                só a velocidade do lucro e a barreira. Padrão 1% (barreira mais larga, duração máx 250 ticks).
              </p>
              {/* Tabela de barreiras reais por taxa (prints do DTrader, 08/12/2026). */}
              <div className="rounded-lg border p-2">
                <div className="mb-1 text-xs font-semibold">
                  Barreira real por taxa
                  {symbol ? ` — ${symbol}` : ""}
                </div>
                {symbol != null && accumulatorBarrierSpec(symbol, cfg.growthRate) != null ? (
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-0.5 pr-2 font-medium">Taxa</th>
                        <th className="py-0.5 pr-2 font-medium">Barreira</th>
                        <th className="py-0.5 text-right font-medium">Duração máx</th>
                      </tr>
                    </thead>
                    <tbody>
                      {GROWTH_RATES.map((g) => {
                        const spec = accumulatorBarrierSpec(symbol, g)!;
                        const selected = Math.abs(cfg.growthRate - g) < 0.001;
                        return (
                          <tr key={g} className={cn(selected && "font-semibold text-foreground")}>
                            <td className="py-0.5 pr-2">
                              {(g * 100).toFixed(0)}%{selected ? " ←" : ""}
                              {Math.abs(g - DEFAULT_ACCU_GROWTH_RATE) < 0.001 ? " (padrão)" : ""}
                            </td>
                            <td className="py-0.5 pr-2">±{(spec.barrierPct * 100).toFixed(5)}%</td>
                            <td className="py-0.5 text-right">{spec.maxTicks} ticks</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      {symbol
                        ? `Sem barreira medida para ${symbol} — a barreira real vem da Deriv ao abrir a ordem. Medidas conhecidas:`
                        : "Barreiras medidas (prints do DTrader):"}
                    </p>
                    <table className="mt-1 w-full text-xs tabular-nums">
                      <thead>
                        <tr className="text-left text-muted-foreground">
                          <th className="py-0.5 pr-2 font-medium">Taxa</th>
                          <th className="py-0.5 pr-2 font-medium">V100 (1s)</th>
                          <th className="py-0.5 pr-2 font-medium">V10 (1s)</th>
                          <th className="py-0.5 text-right font-medium">Duração máx</th>
                        </tr>
                      </thead>
                      <tbody>
                        {GROWTH_RATES.map((g) => (
                          <tr key={g} className={cn(Math.abs(cfg.growthRate - g) < 0.001 && "font-semibold text-foreground")}>
                            <td className="py-0.5 pr-2">
                              {(g * 100).toFixed(0)}%{Math.abs(cfg.growthRate - g) < 0.001 ? " ←" : ""}
                              {Math.abs(g - DEFAULT_ACCU_GROWTH_RATE) < 0.001 ? " (padrão)" : ""}
                            </td>
                            <td className="py-0.5 pr-2">±{(ACCU_BARRIER_PCT_BY_SYMBOL["1HZ100V"]![Math.round(g * 100) - 1]! * 100).toFixed(5)}%</td>
                            <td className="py-0.5 pr-2">±{(ACCU_BARRIER_PCT_BY_SYMBOL["1HZ10V"]![Math.round(g * 100) - 1]! * 100).toFixed(5)}%</td>
                            <td className="py-0.5 text-right">{ACCU_MAX_TICKS_BY_GROWTH[Math.round(g * 100) - 1]} ticks</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="accuTakeProfit">Take Profit Stop (USD)</Label>
                <input
                  id="accuTakeProfit"
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  step={0.1}
                  value={cfg.accuTakeProfit}
                  onChange={(e) => set({ accuTakeProfit: Number(e.target.value) || 1 })}
                  disabled={disabled}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Valor máximo de lucro que a IA espera a ordem atingir para fechar pegando o lucro.
                  Padrão 0,21 (fecho rápido: vende o lucro antes de a faixa reverter e romper).
                  Se a faixa romper antes, perde-se o stake — por isso o bot só entra com a faixa
                  estreita e a volatilidade estável ou a acalmar.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="accuStopLoss">Margem Stop Loss (USD)</Label>
                <input
                  id="accuStopLoss"
                  type="number"
                  inputMode="decimal"
                  min={0.001}
                  step={0.001}
                  value={cfg.accuStopLoss}
                  onChange={(e) => set({ accuStopLoss: Number(e.target.value) || 0.001 })}
                  disabled={disabled}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base sm:h-9 sm:text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Quando a ordem entrar no vermelho, a IA fecha quando a perda chegar a este valor
                  (US$ 0,001 por padrão).
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="accuEarlySell">Venda antecipada automática</Label>
                <p className="text-xs text-muted-foreground">
                  Vende ao atingir o Take Profit Stop ou a Margem Stop Loss.
                </p>
              </div>
              <Switch id="accuEarlySell" checked={cfg.earlySell} onCheckedChange={(v) => set({ earlySell: v })} disabled={disabled} />
            </div>
          </div>
        )}

        {mode === "digit" && (
          <p className="text-xs text-muted-foreground">
            Dígito Par/Ímpar: sempre 1 tick. A estratégia “Frequência de Dígitos” segue o lado dominante nos
            últimos dígitos.
          </p>
        )}

        <p className="text-xs text-muted-foreground border-t pt-3">
          Estratégia ativa:{" "}
          <span className="font-medium text-foreground">
            {strategy === "ai" ? "Entrada imediata — sem análise" : strategyLabel(strategy)}
          </span>
          . Nenhuma estratégia garante lucro — os resultados passados não preveem os futuros.
        </p>
      </CardContent>
    </Card>
  );
}
