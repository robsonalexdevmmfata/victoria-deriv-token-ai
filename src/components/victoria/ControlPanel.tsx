import { useState } from "react";
import { OctagonX, Play, Square } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

export function ControlPanel({ bot }: { bot: VictoriaBot }) {
  const [confirmReal, setConfirmReal] = useState(false);
  const blocked = bot.startErrors.length > 0;

  const onStart = () => {
    if (blocked) {
      bot.startBot();
      return;
    }
    if (bot.env === "real") setConfirmReal(true);
    else bot.startBot();
  };

  return (
    <Card className="bg-card/80">
      <CardContent className="space-y-3 pt-6">
        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="success"
            size="lg"
            className="h-16 text-base font-bold tracking-wide shadow-glow-success active:scale-[0.98]"
            onClick={onStart}
            disabled={bot.running}
          >
            <Play className="size-5!" /> INICIAR BOT
          </Button>
          <Button
            variant="destructive"
            size="lg"
            className="h-16 text-base font-bold tracking-wide shadow-glow-destructive active:scale-[0.98]"
            onClick={bot.stopBot}
            disabled={!bot.running}
          >
            <Square className="size-5!" /> PARAR BOT
          </Button>
        </div>

        <Button
          variant="outline"
          className="w-full border-destructive/60 text-destructive hover:bg-destructive hover:text-destructive-foreground active:scale-[0.99]"
          onClick={bot.killSwitch}
        >
          <OctagonX /> Botão de emergência (Kill-Switch)
        </Button>

        <div className="flex items-center justify-between rounded-lg bg-background/50 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Estado do robô</span>
          <span
            className={cn(
              "font-semibold",
              bot.botStatus === "Em operação…" ||
                bot.botStatus === "IA a analisar…" ||
                bot.botStatus === "A abrir ordem…" ||
                bot.botStatus === "Acompanhando posição" ||
                bot.botStatus === "Meta batida"
                ? "text-success"
                : bot.botStatus === "Em pausa (cooldown)" ||
                    bot.botStatus === "Fora do horário" ||
                    bot.botStatus === "Dados defasados" ||
                    bot.botStatus === "Aguardando recuperação"
                  ? "text-warning"
                  : bot.botStatus === "Perda do dia atingida"
                    ? "text-destructive"
                    : "text-muted-foreground",
            )}
          >
            {bot.botStatus}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-lg bg-background/50 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Lucro do dia</span>
          <span
            className={
              bot.stats.dailyPnl > 0
                ? "font-semibold text-success"
                : bot.stats.dailyPnl < 0
                  ? "font-semibold text-destructive"
                  : "font-semibold text-muted-foreground"
            }
          >
            {bot.stats.dailyPnl >= 0 ? "+" : ""}
            {bot.stats.dailyPnl.toFixed(2)} USD
            {bot.risk.dailyProfitGoal != null && ` / meta ${bot.risk.dailyProfitGoal.toFixed(2)}`}
            {bot.risk.dailyLossLimit != null && ` · limite −${bot.risk.dailyLossLimit.toFixed(2)}`}
          </span>
        </div>

        {bot.risk.scheduleEnabled && (
          <div className="flex items-center justify-between rounded-lg bg-background/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Horário de operação</span>
            <span className={bot.inSchedule ? "font-semibold text-success" : "font-semibold text-warning"}>
              {bot.risk.scheduleStart}–{bot.risk.scheduleEnd} {bot.inSchedule ? "· dentro" : "· fora"}
            </span>
          </div>
        )}

        {blocked && !bot.running && (
          <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
            {bot.startErrors.map((e) => (
              <li key={e}>• {e}</li>
            ))}
          </ul>
        )}
      </CardContent>

      <AlertDialog open={confirmReal} onOpenChange={setConfirmReal}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Iniciar com dinheiro real?</AlertDialogTitle>
            <AlertDialogDescription>
              O robô vai abrir operações na sua Conta Real, com entrada de {bot.risk.stake} USD, Stop Loss de{" "}
              {bot.risk.stopLoss} USD e Meta de {bot.risk.takeProfit} USD. Pode perder dinheiro.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-warning text-warning-foreground hover:bg-warning/90"
              onClick={() => bot.startBot()}
            >
              Sim, iniciar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
