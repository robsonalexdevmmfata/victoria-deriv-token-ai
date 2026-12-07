import { createFileRoute } from "@tanstack/react-router";

import { ChatBubble } from "@/components/victoria/ChatBubble";
import { ConnectionHeader } from "@/components/victoria/ConnectionHeader";
import { ContractPanel } from "@/components/victoria/ContractPanel";
import { ControlPanel } from "@/components/victoria/ControlPanel";
import { DecisionLog } from "@/components/victoria/DecisionLog";
import { DigitPanel } from "@/components/victoria/DigitPanel";
import { JournalPanel } from "@/components/victoria/JournalPanel";
import { MarketPanel } from "@/components/victoria/MarketPanel";
import { OpenPositionPanel } from "@/components/victoria/OpenPositionPanel";
import { KpiGrid, TradesTable } from "@/components/victoria/PerformancePanel";
import { RiskPanel } from "@/components/victoria/RiskPanel";
import { StrategyPanel } from "@/components/victoria/StrategyPanel";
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
  return (
    <main className="mx-auto max-w-[1440px] space-y-4 p-3 md:p-6">
      <ConnectionHeader bot={bot} />
      <KpiGrid bot={bot} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <MarketPanel bot={bot} />
          <DecisionLog bot={bot} />
          <OpenPositionPanel bot={bot} />
          {/* O painel de dígitos só faz sentido no modo Dígito. */}
          {bot.contractMode === "digit" && <DigitPanel bot={bot} />}
          <TradesTable bot={bot} />
          <JournalPanel bot={bot} />
        </div>
        <aside className="space-y-4">
          <ControlPanel bot={bot} />
          <ContractPanel
            mode={bot.contractMode}
            onModeChange={bot.setContractMode}
            cfg={bot.contractCfg}
            onChange={bot.setContractCfg}
            running={bot.running}
            strategy={bot.strategy}
          />
          <StrategyPanel bot={bot} />
          <RiskPanel risk={bot.risk} onChange={bot.setRisk} running={bot.running} />
        </aside>
      </div>
      <p className="pb-4 text-center text-xs text-muted-foreground">
        Negociar envolve risco. Teste sempre primeiro na conta Demo. Nenhuma estratégia garante lucro — os
        resultados passados não preveem resultados futuros.
      </p>
      <ChatBubble bot={bot} />
    </main>
  );
}
