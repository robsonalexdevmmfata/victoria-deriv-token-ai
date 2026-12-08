/**
 * AnalysisTerminalPanel — Central de análise IA dos mercados reais.
 *
 * Outra janela/painel com:
 * - a análise da IA do mercado selecionado (direção, pontuação, classificação);
 * - as configurações de índices (a watchlist: que mercados acompanhar, por tipo);
 * - a temperatura do mercado por símbolo (quente/frio, volatilidade e
 *   sentimento) e o ranking das melhores criptos sem OTC e do mercado
 *   financeiro (Forex);
 * - um terminalzinho com as avaliações do observador, de 15 em 15 s.
 *
 * Tudo em pt-BR, com os valores explícitos (stake/aposta entre
 * parênteses). Só análise — nenhuma operação nestes mercados.
 */

import { useMemo } from "react";
import { Brain, Terminal } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { marketTemperature } from "@/lib/bot/market-temperature";
import { REAL_MARKETS, realMarketName } from "@/lib/bot/real-markets";
import { scoreMarket } from "@/lib/bot/scoring";
import { cn } from "@/lib/utils";
import type { RealMarkets } from "@/hooks/use-real-markets";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function AnalysisTerminalPanel({ bot, markets }: { bot: VictoriaBot; markets: RealMarkets }) {
  const stake = bot.risk.stake;

  const analysis = useMemo(
    () =>
      markets.ticks.length >= 30
        ? scoreMarket(markets.ticks.map((t) => ({ quote: t.quote, pipSize: t.pipSize })))
        : null,
    [markets.ticks],
  );

  // Temperatura + pontuação por símbolo da watchlist (para o ranking).
  const ranked = useMemo(() => {
    const rows = markets.watchlist
      .map((code) => {
        const ticksFor = markets.watchTicks[code] ?? [];
        if (ticksFor.length < 30) return null;
        const temp = marketTemperature(ticksFor.map((t) => t.quote));
        const score = scoreMarket(ticksFor.map((t) => ({ quote: t.quote, pipSize: t.pipSize })));
        return {
          code,
          name: realMarketName(code),
          kind: REAL_MARKETS.find((m) => m.code === code)?.kind ?? "crypto",
          score: score.score,
          direction: score.direction,
          classification: score.classification,
          temp,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r != null)
      .sort((a, b) => b.score - a.score);
    return rows;
  }, [markets.watchlist, markets.watchTicks]);

  const cryptos = ranked.filter((r) => r.kind === "crypto");
  const forex = ranked.filter((r) => r.kind === "forex");
  const selected = REAL_MARKETS.find((m) => m.code === markets.symbol);
  const selectedName = selected?.name ?? markets.symbol;
  const tempSelected = useMemo(
    () => marketTemperature(markets.ticks.map((t) => t.quote)),
    [markets.ticks],
  );

  return (
    <Card className="bg-card/80">
      <CardHeader className="space-y-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Brain className="size-4 text-primary" /> Central de análise IA — mercados reais
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
            só análise — sem operação
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          A IA avalia os mercados não OTC da watchlist (criptos e Forex) e o terminal regista as
          avaliações do observador. Os valores de referência são os do Acumulador — stake US${" "}
          {stake.toFixed(2)} por ordem, TP Stop +US$ {bot.contractCfg.accuTakeProfit.toFixed(2)} —
          mas nenhuma ordem é aberta aqui: a operação nestes mercados só vai para teste em demo depois.
          Nenhuma estratégia garante lucro.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* IA do mercado selecionado + temperatura. */}
        <div className="rounded-xl border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">Análise da IA — {selectedName}</span>
            {tempSelected && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold",
                  tempSelected.temperature === "Quente"
                    ? "bg-destructive/15 text-destructive"
                    : tempSelected.temperature === "Frio"
                      ? "bg-primary/15 text-primary"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {tempSelected.temperature} · {tempSelected.sentiment}
              </span>
            )}
          </div>
          {analysis == null ? (
            <p className="mt-1 text-xs text-muted-foreground">
              A recolher dados de {selectedName}… (a análise precisa de 30 ticks).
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
              <p className="mt-1 text-xs text-muted-foreground">
                {tempSelected
                  ? `Temperatura: ${tempSelected.label} · ATR ${tempSelected.atrPct.toFixed(3)}% do preço · volatilidade recente ${(tempSelected.volRatio * 100).toFixed(0)}% da anterior`
                  : "Temperatura: sem dados suficientes."}
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {analysis.reasons.map((r) => (
                  <li key={r}>• {r}</li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* Configurações de índices (watchlist). */}
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Configurações de índices — mercados a acompanhar ({markets.watchlist.length}/6)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {markets.watchlist.map((code) => {
              const m = REAL_MARKETS.find((x) => x.code === code);
              return (
                <span
                  key={code}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs font-semibold",
                    code === markets.symbol && "border-primary bg-primary/10 text-primary",
                  )}
                >
                  {realMarketName(code)} · {m?.kind === "forex" ? "Forex" : "cripto"}
                  {code !== markets.symbol && (
                    <button
                      type="button"
                      aria-label={`Remover ${realMarketName(code)}`}
                      onClick={() => markets.removeFromWatchlist(code)}
                      className="ml-1 text-muted-foreground hover:text-destructive"
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Adicione ou remova mercados no card “Mercados não OTC — a acompanhar” (botão “+”). O
            mercado selecionado não pode ser removido.
          </p>
        </div>

        {/* Temperatura por símbolo + ranking. */}
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Temperatura do mercado por símbolo (stake US$ {stake.toFixed(2)})
          </div>
          {ranked.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              A recolher dados da watchlist… (cada mercado precisa de 30 ticks).
            </p>
          ) : (
            <ul className="space-y-1.5">
              {ranked.map((r) => (
                <li
                  key={r.code}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs"
                >
                  <span className="font-semibold">
                    {r.name} <span className="font-normal text-muted-foreground">· {r.code}</span>
                  </span>
                  <span
                    className={cn(
                      "rounded-md px-2 py-0.5 font-semibold",
                      r.temp?.temperature === "Quente"
                        ? "bg-destructive/15 text-destructive"
                        : r.temp?.temperature === "Frio"
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {r.temp?.temperature ?? "—"} ({r.temp?.sentiment ?? "—"})
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    RSI {r.temp?.rsi14.toFixed(0) ?? "—"} · ATR{" "}
                    {r.temp ? `${r.temp.atrPct.toFixed(3)}%` : "—"} · score {r.score}% ·{" "}
                    {r.direction === "up" ? "subida" : r.direction === "down" ? "descida" : "sem direção"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <div className="rounded-lg border p-2">
              <div className="mb-1 text-xs font-semibold">Melhores criptos sem OTC</div>
              {cryptos.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sem criptos com dados suficientes.</p>
              ) : (
                <ul className="space-y-0.5 text-xs">
                  {cryptos.map((r, i) => (
                    <li key={r.code} className="flex justify-between gap-2">
                      <span>
                        {i + 1}. {r.name} — {r.temp?.temperature} ({r.temp?.sentiment})
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        score {r.score}% · RSI {r.temp?.rsi14.toFixed(0) ?? "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border p-2">
              <div className="mb-1 text-xs font-semibold">Mercado financeiro (Forex)</div>
              {forex.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sem pares Forex com dados suficientes.</p>
              ) : (
                <ul className="space-y-0.5 text-xs">
                  {forex.map((r, i) => (
                    <li key={r.code} className="flex justify-between gap-2">
                      <span>
                        {i + 1}. {r.name} — {r.temp?.temperature} ({r.temp?.sentiment})
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        score {r.score}% · RSI {r.temp?.rsi14.toFixed(0) ?? "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        {/* Terminalzinho do observador. */}
        <div>
          <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Terminal className="size-3.5" /> Terminal do observador
            <span className="font-normal normal-case">
              {markets.observing ? "· a avaliar de 15 em 15 s" : "· parado"}
            </span>
          </div>
          <div className="max-h-44 space-y-1 overflow-auto rounded-lg border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
            {markets.observations.length === 0 ? (
              <p className="text-muted-foreground">
                {markets.observing
                  ? "A avaliar a watchlist… as avaliações aparecem aqui."
                  : "Observador parado. Toque em “Iniciar bot” no card de mercados para começar a avaliar (só análise, sem operação)."}
              </p>
            ) : (
              markets.observations.map((o) => (
                <p key={o.id} className="whitespace-nowrap">
                  <span className="text-muted-foreground">
                    {new Date(o.at).toLocaleTimeString("pt-PT", { hour12: false })}
                  </span>{" "}
                  <span className="font-semibold">{realMarketName(o.symbol)}</span> · {o.temperature} (
                  {o.sentiment}) · score {o.score}% ·{" "}
                  {o.direction === "up" ? "subida" : o.direction === "down" ? "descida" : "sem direção"} ·{" "}
                  RSI {o.rsi14.toFixed(0)} · {o.classification} (stake US$ {stake.toFixed(2)})
                </p>
              ))
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            As avaliações são só leitura: nenhuma ordem é aberta a partir daqui. Para operar nestes
            mercados, primeiro o teste em demo.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
