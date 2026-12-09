import { createFileRoute } from "@tanstack/react-router";

import { AccumulatorPanel } from "@/components/victoria/AccumulatorPanel";
import { AnalysisTerminalPanel } from "@/components/victoria/AnalysisTerminalPanel";
import { ChatBubble } from "@/components/victoria/ChatBubble";
import { ConnectionHeader } from "@/components/victoria/ConnectionHeader";
import { ContractPanel } from "@/components/victoria/ContractPanel";
import { ControlPanel } from "@/components/victoria/ControlPanel";
import { DecisionLog } from "@/components/victoria/DecisionLog";
import { DigitPanel } from "@/components/victoria/DigitPanel";
import { JournalPanel } from "@/components/victoria/JournalPanel";
import { MarketWatchCard } from "@/components/victoria/MarketWatchCard";
import { RealMarketsPanel } from "@/components/victoria/RealMarketsPanel";
import { MarketPanel } from "@/components/victoria/MarketPanel";
import { OpenPositionPanel } from "@/components/victoria/OpenPositionPanel";
import { KpiGrid, TradesTable } from "@/components/victoria/PerformancePanel";
import { RiskPanel } from "@/components/victoria/RiskPanel";
import { StrategyPanel } from "@/components/victoria/StrategyPanel";
import { useRealMarkets } from "@/hooks/use-real-markets";
import { useVictoriaBot } from "@/hooks/use-victoria-bot";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Victoria IA — Robô de Negociação Deriv" },
      {
        name: "description",
        content: "Painel de robô de ticks para a Deriv com filtro de confiança, gestão de risco e operações em direto.",
      },
      { property: "og:title", content: "Victoria IA — Robô de Negociação Deriv" },
      {
        property: "og:description",
        content: "Estratégias automáticas de ticks na Deriv com filtro de confiança e gestão de risco.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const bot = useVictoriaBot();
  // Mercados reais partilhados pelos três painéis da seção (gráficos, card
  // de acompanhamento e central de análise) — uma só ligação à Deriv.
  const markets = useRealMarkets(bot.placeForexOrder);
  return (
    <main className="mx-auto max-w-[1440px] space-y-4 px-3 pb-28 pt-3 md:px-6 md:pb-10 md:pt-6">
      {/*
        pb-28 no celular: o botão flutuante de chat (fixo, canto inferior
        direito) nunca pode tapar o rodapé nem o último painel — a página
        termina com uma margem maior do que a altura do botão.
      */}
      <ConnectionHeader bot={bot} />
      <KpiGrid bot={bot} />
      {/*
        Layout: no desktop, duas colunas (conteúdo + barra lateral de 380px).
        No celular, as duas colunas viram uma só coluna (display: contents) e
        cada painel ganha uma ordem pensada para o uso no telemóvel — a ordem
        lógica de configuração e operação: primeiro o Tipo de Contrato (com
        Duração/Taxa/Take Profit), depois o gráfico, e o INICIAR/PARAR logo a
        seguir às configurações que ele executa; só depois a operação aberta,
        a estratégia e o risco, e por fim o registo e as tabelas. `min-w-0`
        impede que um painel largo (ex.: a tabela de operações) estique a
        coluna para lá da largura do ecrã. No desktop a ordem é a da DOM
        (as classes order-* só valem no flex do celular).
      */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_380px]">
        <div className="contents min-w-0 lg:block lg:space-y-4">
          {/*
            Modo Acumulador: o gráfico geral dá lugar ao gráfico próprio do
            Acumulador — preço do símbolo do acumulador, faixa (barreiras) e
            a ordem aberta dele no mesmo painel. Nos outros modos continua
            o gráfico de mercado geral.
          */}
          <div className="order-2">
            {bot.contractMode === "accumulator" ? (
              <AccumulatorPanel bot={bot} />
            ) : (
              <MarketPanel bot={bot} />
            )}
          </div>
          <div className="order-7">
            <DecisionLog bot={bot} />
          </div>
          <div className="order-4">
            <OpenPositionPanel bot={bot} />
          </div>
          {/* O painel de dígitos só faz sentido no modo Dígito. */}
          {bot.contractMode === "digit" && (
            <div className="order-8">
              <DigitPanel bot={bot} />
            </div>
          )}
          <div className="order-9">
            <TradesTable bot={bot} />
          </div>
          <div className="order-10">
            <JournalPanel bot={bot} />
          </div>
        </div>
        <aside className="contents min-w-0 lg:block lg:space-y-4">
          <div className="order-3">
            <ControlPanel bot={bot} />
          </div>
          <div className="order-1">
            <ContractPanel
              mode={bot.contractMode}
              onModeChange={bot.setContractMode}
              cfg={bot.contractCfg}
              onChange={bot.setContractCfg}
              running={bot.running}
              strategy={bot.strategy}
              multipliers={bot.multipliers}
              symbol={bot.symbol}
              stake={bot.risk.stake}
            />
          </div>
          <div className="order-5">
            <StrategyPanel bot={bot} />
          </div>
          <div className="order-6">
            <RiskPanel risk={bot.risk} onChange={bot.setRisk} running={bot.running} />
          </div>
        </aside>
      </div>
      {/*
        Mercados reais (não OTC) — seção separada do bot de Volatility:
        Forex e cripto da Deriv, só gráficos, indicadores e análise da IA.
        Sem operação: a operação nestes mercados ainda não foi testada em demo.
      */}
      <RealMarketsPanel bot={bot} markets={markets} />
      <MarketWatchCard bot={bot} markets={markets} />
      <AnalysisTerminalPanel bot={bot} markets={markets} />
      <p className="pb-4 text-center text-xs text-muted-foreground">
        Negociar envolve risco. Teste sempre primeiro na conta Demo. Nenhuma estratégia garante lucro — os
        resultados passados não preveem resultados futuros.
      </p>
      <ChatBubble bot={bot} />
    </main>
  );
}
