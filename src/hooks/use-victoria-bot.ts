import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { DerivSocket } from "@/lib/deriv/socket";
import { DERIV_PUBLIC_WS } from "@/lib/deriv/rest";
import type {
  AccountType,
  BalanceResponse,
  BuyResponse,
  ConnectionStatus,
  ContractType,
  ContractsForResponse,
  DerivAccount,
  DerivResponse,
  HistoryResponse,
  ProposalOpenContractResponse,
  ProposalResponse,
  SellResponse,
} from "@/lib/deriv/types";
import {
  buildProposalParams,
  clampMultiplier,
  DEFAULT_CONTRACT_CONFIG,
  multipliersForSymbol,
  shouldEarlySell,
  type ContractConfig,
  type ContractMode,
} from "@/lib/bot/contracts";
import {
  analyze,
  contractLabel,
  passesFilter,
  STRATEGIES_BY_MODE,
  type PricePoint,
  type Signal,
  type StrategyId,
} from "@/lib/bot/strategies";
import { analyzeMarket, regimeGate, volatilityGate } from "@/lib/bot/filters";
import {
  clampConfidenceForMode,
  DEFAULT_OPERATION_MODE,
  OPERATION_MODES,
  type OperationMode,
} from "@/lib/bot/modes";
import {
  canOpenNewTrade,
  dailyStopReason,
  dayKeyLocal,
  DEFAULT_RISK,
  isPaused,
  nextStake,
  pauseUntilMs,
  REOPEN_DELAY_MS,
  shouldPauseAfterLosses,
  stopReason,
  STOP_MESSAGES,
  validateStart,
  withinSchedule,
  type RiskConfig,
} from "@/lib/bot/risk";
import { aiAllows, aiOfflineAllows, canAskAi, summarizeTicks, type AiVerdict } from "@/lib/bot/ai";
import {
  accumulatorTicksElapsed,
  accuSellAllowed,
  analysisScopeForMode,
  isFreshTickForEntry,
  shouldExitAccuEarly,
} from "@/lib/bot/accumulator";
import { confirmTrade } from "@/lib/ai/trade-confirm.functions";
import { closeReasonLabel, guardianDecision, type CloseReason } from "@/lib/bot/guardian";
import {
  appendNotification,
  BROWSER_NOTIFY_STORAGE_KEY,
  countUnread,
  loadNotifications,
  loadStoredFlag,
  markAllRead,
  playBeep,
  requestBrowserPermission,
  saveNotifications,
  saveStoredFlag,
  sendBrowserNotification,
  SOUND_NOTIFY_STORAGE_KEY,
  vibrate,
  type AppNotification,
  type NotificationKind,
} from "@/lib/bot/notifications";
import {
  loadJournal,
  saveJournal,
  summarizeJournal,
  type JournalEntry,
  type JournalSummary,
} from "@/lib/bot/journal";
import { clearTrades, loadTrades, saveTrades } from "@/lib/bot/trades-store";
import { type MarketScore } from "@/lib/bot/scoring";
import { FOREX_DURATIONS, forexRiskReason, freshForexCandle } from "@/lib/bot/forex";
import type { Candle } from "@/lib/bot/candle-signal";

const ACCOUNTS_REFRESH_MS = 30_000;
/** Sem ticks novos por mais de 10s, os dados estão defasados — não operar. */
const STALE_TICK_MS = 10_000;
const MAX_DECISION_LOG = 40;
/** Janela de supressão de motivos repetidos no log de decisões. */
const DECISION_LOG_DEDUPE_MS = 30_000;

export interface TickPoint extends PricePoint {
  epoch: number;
}

export interface TradeRow {
  id: number;
  time: number;
  symbol: string;
  type: ContractType;
  mode: ContractMode;
  entry: number | null;
  exit: number | null;
  stake: number;
  pnl: number | null;
  status: "OPEN" | "WIN" | "LOSS";
  /** Payout máximo informado pela Deriv na proposta (ACCU). */
  maxPayout: number | null;
  /**
   * Barreiras reais do Acumulador ao vivo (`proposal_open_contract`:
   * `high_barrier`/`low_barrier` da Deriv). null = ainda sem leitura ao
   * vivo — nesse caso vale a tabela medida do símbolo, se houver.
   */
  barrierHigh?: number | null;
  barrierLow?: number | null;
  /** Duração máxima em ticks informada na proposta (`maximum_ticks`, ACCU). */
  maxTicks?: number | null;
  /** true quando o contrato foi vendido antecipado pelo bot (TP/SL). */
  soldEarly: boolean;
  /** Melhor lucro atingido enquanto o contrato esteve aberto (Guardian). */
  peakProfit: number;
  /** Preço de venda disponível neste momento (MULT/ACCU). */
  sellPrice: number | null;
  /** Motivo da entrada (sinal ou veredito da IA). */
  entryReason: string | null;
  /** Motivo do fecho (rótulo dinâmico com os valores configurados — ver `closeReasonLabel`). */
  closeReason: CloseReason | null;
}

/** Entrada do log de decisões: por que entrou ou por que NÃO entrou. */
export interface DecisionEntry {
  id: number;
  at: number;
  kind: "entry" | "skip" | "info";
  reason: string;
}

const MAX_TICKS = 300;

/**
 * Arredondamento de 4 casas para acumular PnL: o alvo do Multiplicador é
 * 0,002 — arredondar para 2 casas faria cada lucro de 0,002 desaparecer
 * (0,00) e a meta diária nunca acumulava. Comparações de lucro usam o valor bruto.
 */
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Resposta de GET /api/connect (o token nunca sai do servidor). */
export interface ServerAccountSummary {
  loginid: string;
  balance: number | string;
  currency: string;
}

export interface ConnectResponse {
  appId: string;
  accounts: DerivAccount[];
  demo: ServerAccountSummary | null;
  real: ServerAccountSummary | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function useVictoriaBot() {
  // --- credenciais do servidor & ambiente (o token nunca vem para o navegador)
  const [appId, setAppId] = useState("");
  const [env, setEnv] = useState<AccountType>("demo");

  // --- connection
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [ping, setPing] = useState<number | null>(null);
  const [mode, setMode] = useState<"public" | "auth" | "off">("off");
  const [account, setAccount] = useState<DerivAccount | null>(null);
  const [accounts, setAccounts] = useState<DerivAccount[]>([]);
  const [balance, setBalance] = useState<{ value: number; currency: string } | null>(null);
  const balanceRef = useRef(balance);
  balanceRef.current = balance;
  const [authBusy, setAuthBusy] = useState(false);
  /** Último erro de ligação, exibido no cabeçalho (além do toast). */
  const [authError, setAuthError] = useState<string | null>(null);

  // --- AI (Groq) confirmation
  const [aiConfirm, setAiConfirm] = useState(true);
  const [aiMinConfidence, setAiMinConfidenceState] = useState(
    OPERATION_MODES[DEFAULT_OPERATION_MODE].default,
  );
  const [lastAiVerdict, setLastAiVerdict] = useState<(AiVerdict & { at: number; asked: string }) | null>(null);
  const [aiThinking, setAiThinking] = useState(false);
  /**
   * IA offline: true depois de um veredito falhado (sem chave Groq, limite
   * de pedidos, timeout) — nesse caso a entrada segue pelo sinal local e o
   * painel avisa "IA offline — operando só com sinal local". Volta a false
   * quando um veredito válido chega.
   */
  const [aiOffline, setAiOffline] = useState(false);

  // --- market
  const [symbol, setSymbolState] = useState("R_100");
  const [ticks, setTicks] = useState<TickPoint[]>([]);

  // --- multiplicadores válidos do símbolo atual (lista da Deriv ou fallback)
  // O limite varia por símbolo (R_100: até x400); o painel mostra só esta
  // lista e o bot nunca compra com um multiplicador fora dela.
  const [multipliers, setMultipliers] = useState<readonly number[]>(() => multipliersForSymbol("R_100"));

  // --- modo de operação por confiança (Sniper / Conservador / Agressivo)
  // O modo trava os dois limites de confiança na sua faixa: o slider da
  // estratégia e o da IA movem-se sempre juntos dentro do modo.
  const [operationMode, setOperationModeState] = useState<OperationMode>(DEFAULT_OPERATION_MODE);
  const [minConfidence, setMinConfidenceState] = useState(
    OPERATION_MODES[DEFAULT_OPERATION_MODE].default,
  );
  const setMinConfidence = useCallback(
    (v: number) => setMinConfidenceState(clampConfidenceForMode(operationMode, v)),
    [operationMode],
  );
  const setAiMinConfidence = useCallback(
    (v: number) => setAiMinConfidenceState(clampConfidenceForMode(operationMode, v)),
    [operationMode],
  );
  const setOperationMode = useCallback((m: OperationMode) => {
    setOperationModeState(m);
    const def = OPERATION_MODES[m].default;
    setMinConfidenceState(def);
    setAiMinConfidenceState(def);
  }, []);

  // --- strategy & risk
  const [strategy, setStrategy] = useState<StrategyId>("bollinger");
  const [analysisWindow, setAnalysisWindowRaw] = useState(10);
  /** Janela de análise em ticks (1–10). O setter trava o valor no intervalo. */
  const setAnalysisWindow = useCallback(
    (v: number) => setAnalysisWindowRaw(Math.min(10, Math.max(1, Math.round(v)))),
    [],
  );
  const [risk, setRisk] = useState<RiskConfig>(DEFAULT_RISK);

  // --- tipo de contrato (Rise/Fall, Dígito, Acumulador, Multiplicador)
  const [contractMode, setContractModeState] = useState<ContractMode>("rise_fall");
  const [contractCfg, setContractCfg] = useState<ContractConfig>(DEFAULT_CONTRACT_CONFIG);

  // --- escopo de análise: UM símbolo de cada vez, sempre.
  // No Acumulador é regra explícita: a estratégia, os ticks subscritos e a
  // IA analisam SÓ o símbolo do acumulador selecionado — nunca os outros
  // Volatility ao mesmo tempo. (O socket só subscreve `symbol`; isto torna
  // a regra visível no painel e testável em `accumulator.ts`.)
  const analysisScope = useMemo(
    () => analysisScopeForMode(contractMode, symbol),
    [contractMode, symbol],
  );

  // --- bot
  const [running, setRunning] = useState(false);
  /** Histórico persistido no navegador (localStorage): sobrevive ao recarregar a página. */
  const [trades, setTrades] = useState<TradeRow[]>(() => loadTrades());
  useEffect(() => {
    saveTrades(trades);
  }, [trades]);
  const [lastSignal, setLastSignal] = useState<Signal | null>(null);
  const [busy, setBusy] = useState(false);
  /** Última atualização ao vivo do contrato aberto (proposal_open_contract, por tick). */
  const [openPositionUpdatedAt, setOpenPositionUpdatedAt] = useState<number | null>(null);

  // --- log de decisões (transparência: por que entrou / por que não entrou)
  const [decisionLog, setDecisionLog] = useState<DecisionEntry[]>([]);
  const decisionLogRef = useRef<DecisionEntry[]>([]);
  const decisionIdRef = useRef(0);
  const logDecision = useCallback((kind: DecisionEntry["kind"], reason: string) => {
    const now = Date.now();
    const last = decisionLogRef.current[0];
    if (last && last.kind === kind && last.reason === reason && now - last.at < DECISION_LOG_DEDUPE_MS)
      return; // mesmo motivo repetido: não inundar o log
    const entry: DecisionEntry = { id: ++decisionIdRef.current, at: now, kind, reason };
    const next = [entry, ...decisionLogRef.current].slice(0, MAX_DECISION_LOG);
    decisionLogRef.current = next;
    setDecisionLog(next);
  }, []);

  // --- central de notificações (abertura/fecho de ordens)
  // Toast imediato + sino no cabeçalho com histórico persistido localmente
  // + notificação do navegador (só com permissão) + som/vibração opcionais.
  const [notifications, setNotifications] = useState<AppNotification[]>(() => loadNotifications());
  const notificationsRef = useRef<AppNotification[]>(notifications);
  const [browserNotifyEnabled, setBrowserNotifyEnabledState] = useState(() =>
    loadStoredFlag(BROWSER_NOTIFY_STORAGE_KEY, false),
  );
  const browserNotifyRef = useRef(browserNotifyEnabled);
  const [soundEnabled, setSoundEnabledState] = useState(() =>
    loadStoredFlag(SOUND_NOTIFY_STORAGE_KEY, true),
  );
  const soundRef = useRef(soundEnabled);
  const unreadNotifications = useMemo(() => countUnread(notifications), [notifications]);

  /** Avisa uma abertura/fecho de ordem por todas as vias ativas. */
  const notify = useCallback(
    (kind: NotificationKind, title: string, body: string, tone: "success" | "warning" | "error" | "info") => {
      const next = appendNotification(notificationsRef.current, { at: Date.now(), kind, title, body });
      notificationsRef.current = next;
      setNotifications(next);
      saveNotifications(next);
      if (tone === "success") toast.success(title, { description: body });
      else if (tone === "warning") toast.warning(title, { description: body });
      else if (tone === "error") toast.error(title, { description: body });
      else toast.info(title, { description: body });
      if (browserNotifyRef.current) sendBrowserNotification(title, body);
      if (soundRef.current) {
        playBeep();
        vibrate(120);
      }
    },
    [],
  );

  const markNotificationsRead = useCallback(() => {
    const next = markAllRead(notificationsRef.current);
    notificationsRef.current = next;
    setNotifications(next);
    saveNotifications(next);
  }, []);

  const clearNotifications = useCallback(() => {
    notificationsRef.current = [];
    setNotifications([]);
    saveNotifications([]);
  }, []);

  /** Liga/desliga as notificações do navegador (pede permissão ao ativar). */
  const setBrowserNotifyEnabled = useCallback(async (v: boolean): Promise<boolean> => {
    if (v) {
      const perm = await requestBrowserPermission();
      if (perm !== "granted") {
        toast.error("Permissão negada — ative as notificações do navegador nas definições do browser.");
        return false;
      }
    }
    browserNotifyRef.current = v;
    setBrowserNotifyEnabledState(v);
    saveStoredFlag(BROWSER_NOTIFY_STORAGE_KEY, v);
    return true;
  }, []);

  const setSoundEnabled = useCallback((v: boolean) => {
    soundRef.current = v;
    setSoundEnabledState(v);
    saveStoredFlag(SOUND_NOTIFY_STORAGE_KEY, v);
  }, []);

  // --- pausa por perdas seguidas (com cooldown, retoma sozinha)
  const [pausedUntil, setPausedUntil] = useState<number | null>(null);
  const pausedUntilRef = useRef<number | null>(null);
  /** Motivo da última paragem por meta diária (para o estado mostrar "Meta batida"). */
  const [stopKind, setStopKind] = useState<"daily_goal" | "daily_loss" | null>(null);
  const setPaused = useCallback((until: number | null) => {
    pausedUntilRef.current = until;
    setPausedUntil(until);
  }, []);

  // --- frescura dos dados
  const lastTickAtRef = useRef(0);
  const [lastTickAt, setLastTickAt] = useState(0);
  const [ticksStale, setTicksStale] = useState(false);
  /** Instante (ms) a partir do qual se pode abrir a próxima ordem no Multiplicador (atraso técnico anti-duplicata após um fecho). */
  const nextOpenAtRef = useRef(0);
  /** Epoch do último tick no momento do fecho — a próxima entrada exige um tick novo. */
  const lastCloseTickEpochRef = useRef<number | null>(null);

  // --- pontuação do motor (outros modos) e diário de operações
  // No Multiplicador não há pontuação: fica sempre null.
  const [lastScore] = useState<MarketScore | null>(null);
  const [journal, setJournal] = useState<JournalEntry[]>(() => loadJournal());
  useEffect(() => {
    saveJournal(journal);
  }, [journal]);
  const journalSummary: JournalSummary = useMemo(() => summarizeJournal(journal), [journal]);

  // --- estado da ligação (para o filtro de qualidade)
  const statusRef = useRef<ConnectionStatus>("disconnected");
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // refs mirrored for the socket callbacks
  const socketRef = useRef<DerivSocket | null>(null);
  const symbolRef = useRef(symbol);
  const ticksRef = useRef<TickPoint[]>([]);
  const modeRef = useRef(mode);
  const envRef = useRef(env);
  envRef.current = env;
  const runningRef = useRef(false);
  const busyRef = useRef(false);
  const cfgRef = useRef({
    strategy,
    minConfidence,
    analysisWindow,
    risk,
    aiConfirm,
    aiMinConfidence,
    contractMode,
    contractCfg,
  });
  const statsRef = useRef({ totalPnl: 0, consecutiveLosses: 0 });
  /** Lucro/prejuízo do dia (hora local) — zera à meia-noite, não a cada arranque. */
  const dailyStatsRef = useRef({ date: dayKeyLocal(), totalPnl: 0 });
  const lastStakeRef = useRef<number | null>(null);
  const lastWasLossRef = useRef(false);
  const openContractsRef = useRef(
    new Map<
      number,
      {
        stake: number;
        mode: ContractMode;
        /** Símbolo da ordem (para a barreira certa do Acumulador). */
        symbol: string;
        takeProfit: number | null;
        stopLoss: number | null;
        /** Barreiras reais ao vivo (`proposal_open_contract`, ACCU). */
        barrierHigh: number | null;
        barrierLow: number | null;
        /** Duração máxima em ticks da proposta (ACCU). */
        maxTicks: number | null;
        sellRequested?: boolean;
        /** Melhor lucro atingido (Guardian). */
        peakProfit: number;
        /** Último lucro visto (para contar quedas seguidas). */
        lastProfit: number | null;
        /** Nº de atualizações seguidas em que o lucro caiu. */
        declines: number;
        /** Motivo do fecho pedido pelo Guardian. */
        closeReason: CloseReason | null;
        /** Não tentar vender de novo antes deste instante (após falha). */
        sellRetryAt: number;
      }
    >(),
  );
  const currencyRef = useRef("USD");
  const aiRejectedAtRef = useRef<number | null>(null);
  const tradesRef = useRef<TradeRow[]>([]);

  useEffect(() => {
    cfgRef.current = { strategy, minConfidence, analysisWindow, risk, aiConfirm, aiMinConfidence, contractMode, contractCfg };
  }, [strategy, minConfidence, analysisWindow, risk, aiConfirm, aiMinConfidence, contractMode, contractCfg]);
  useEffect(() => {
    tradesRef.current = trades;
  }, [trades]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const resetDailyIfNeeded = useCallback(() => {
    const today = dayKeyLocal();
    if (dailyStatsRef.current.date !== today) {
      dailyStatsRef.current = { date: today, totalPnl: 0 };
    }
  }, []);

  /** Contas + App ID vindos do servidor (o token nunca sai do servidor). */
  const loadServerAccounts = useCallback(async (): Promise<ConnectResponse> => {
    const res = await fetch("/api/connect");
    const body = (await res.json().catch(() => null)) as (ConnectResponse & { error?: string }) | null;
    if (!res.ok) throw new Error(body?.error ?? `Falha ao ligar à Deriv (${res.status})`);
    if (!body) throw new Error("O servidor não devolveu as contas");
    return body;
  }, []);

  /** URL de uso único para o WebSocket autenticado (mintada no servidor). */
  const requestOtpUrl = useCallback(async (accountId: string): Promise<string> => {
    const res = await fetch("/api/otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
    const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
    if (!res.ok) throw new Error(body?.error ?? `Falha ao obter ligação (${res.status})`);
    if (!body?.url) throw new Error("A Deriv não devolveu o endereço de ligação");
    return body.url;
  }, []);

  // App ID e saldos (só leitura) vindos do servidor ao abrir o painel.
  useEffect(() => {
    let cancelled = false;
    loadServerAccounts()
      .then((data) => {
        if (cancelled) return;
        setAppId(data.appId);
        setAccounts(data.accounts);
      })
      .catch((e) => {
        if (!cancelled) setAuthError(e instanceof Error ? e.message : "Falha ao ligar à Deriv");
      });
    return () => {
      cancelled = true;
    };
  }, [loadServerAccounts]);

  const setBusyBoth = (v: boolean) => {
    busyRef.current = v;
    setBusy(v);
  };

  const stopBot = useCallback((message?: string) => {
    runningRef.current = false;
    setRunning(false);
    if (message) toast.warning(message);
  }, []);

  /**
   * Venda antecipada de um contrato aberto (MULT/ACCU): price 0 = vender ao preço de mercado.
   * Devolve true só quando a API da Deriv confirma a venda — nunca se simula o encerramento:
   * a operação só é dada como fechada quando o `proposal_open_contract` reporta is_sold=1.
   */
  const sellContract = useCallback(async (contractId: number): Promise<boolean> => {
    const sock = socketRef.current;
    if (!sock?.isOpen) return false;
    try {
      const res = await sock.send<SellResponse>({ sell: contractId, price: 0 });
      return res.sell != null;
    } catch {
      return false;
    }
  }, []);

  // ---------- trade settlement
  const handleContract = useCallback(
    (msg: ProposalOpenContractResponse) => {
      const c = msg.proposal_open_contract;
      if (!c?.contract_id) return;
      const id = c.contract_id;
      const tracked = openContractsRef.current.get(id);
      if (!tracked) return;
      // A Deriv transmite o contrato aberto a cada tick — esta é a fonte do
      // P/L ao vivo do painel da operação aberta.
      setOpenPositionUpdatedAt(Date.now());
      const entry = num(c.entry_spot);
      const exit = num(c.exit_spot);
      const profit = num(c.profit);
      const sellPrice = num(c.bid_price) ?? num(c.current_value);
      const sold = c.is_sold === 1;
      // Barreiras reais do Acumulador ao vivo (`proposal_open_contract`):
      // quando chegam, substituem a tabela — é a fonte autoritária, e é
      // a única fonte para símbolos sem medição (ex.: R_100).
      const liveHigh = num(c.high_barrier);
      const liveLow = num(c.low_barrier);
      if (tracked.mode === "accumulator" && liveHigh != null && liveLow != null) {
        tracked.barrierHigh = liveHigh;
        tracked.barrierLow = liveLow;
      }
      // P/L final ÚNICO do fecho: o `profit` da Deriv é a autoridade; sem
      // ele, usa-se o preço de venda final menos o stake; sem isso, o
      // último P/L ao vivo. Antes, o diário usava `profit ?? 0` e a tabela
      // de operações mantinha o último P/L ao vivo — os dois divergiam
      // (ex.: fecho sem `profit` registava 0 no diário e +0,19 na tabela).
      // Agora operações, diário, estatísticas do dia e log usam este valor.
      const finalSellPrice = num(c.sell_price) ?? sellPrice;
      const finalPnl =
        profit ?? (finalSellPrice != null ? round4(finalSellPrice - tracked.stake) : null);

      setTrades((rows) =>
        rows.map((r) =>
          r.id === id
            ? {
                ...r,
                entry: entry ?? r.entry,
                exit: exit ?? r.exit,
                pnl: sold ? (finalPnl ?? r.pnl) : (profit ?? r.pnl),
                peakProfit: profit != null ? Math.max(r.peakProfit, profit) : r.peakProfit,
                sellPrice: sellPrice ?? r.sellPrice,
                barrierHigh: tracked.barrierHigh ?? r.barrierHigh ?? null,
                barrierLow: tracked.barrierLow ?? r.barrierLow ?? null,
                status: sold ? (finalPnl != null && finalPnl > 0 ? "WIN" : "LOSS") : "OPEN",
                soldEarly: sold ? (tracked.sellRequested ?? false) : r.soldEarly,
                closeReason: sold ? (tracked.closeReason ?? r.closeReason) : r.closeReason,
              }
            : r,
        ),
      );

      // Contrato ainda aberto: o Smart Profit Guardian decide segurar ou vender.
      if (!sold) {
        if (profit != null && !tracked.sellRequested) {
          // Atualiza o pico e as quedas seguidas do lucro.
          if (profit > tracked.peakProfit) tracked.peakProfit = profit;
          tracked.declines =
            tracked.lastProfit != null && profit < tracked.lastProfit ? tracked.declines + 1 : 0;
          tracked.lastProfit = profit;

          if (tracked.mode === "multiplier") {
            const { contractCfg: cc } = cfgRef.current;
            const decision = guardianDecision(profit, tracked.peakProfit, tracked.declines, {
              takeProfit: cc.multTakeProfit,
              stopLoss: cc.multStopLoss,
              trailingEnabled: cc.multTrailingEnabled,
              trailingTrigger: cc.multTrailingTrigger,
              trailingGiveback: cc.multTrailingGiveback,
            });
            if (decision.action === "sell" && Date.now() >= tracked.sellRetryAt) {
              tracked.sellRequested = true;
              tracked.closeReason = decision.closeReason;
              void sellContract(id).then((ok) => {
                if (!ok) {
                  // Venda não confirmada pela API: não simular o fecho — tenta de novo no próximo tick.
                  tracked.sellRequested = false;
                  tracked.sellRetryAt = Date.now() + 5_000;
                  logDecision(
                    "info",
                    "Venda antecipada indisponível — o contrato continua aberto; o stop loss da Deriv continua ativo",
                  );
                  toast.error("Venda antecipada indisponível — o contrato continua aberto");
                }
              });
            }
          } else if (tracked.mode === "accumulator") {
            const { contractCfg: cc } = cfgRef.current;
            // Nunca vender em negativo: só o TP (lucro positivo) fecha a ordem.
            const earlySell =
              accuSellAllowed(profit) && shouldEarlySell(profit, tracked.takeProfit, null, cc.earlySell);
            // Saída antecipada por aproximação da barreira (fecho rápido):
            // lucro parcial (≥ metade do TP Stop) com o preço encostado na
            // barreira — vende antes do rompimento levar o stake inteiro.
            const lastTick = ticksRef.current[ticksRef.current.length - 1];
            const barrierExit =
              cc.earlySell &&
              entry != null &&
              lastTick != null &&
              tracked.takeProfit != null &&
              shouldExitAccuEarly({
                entrySpot: entry,
                growthRate: cc.growthRate,
                symbol: tracked.symbol,
                takeProfit: tracked.takeProfit,
                currentQuote: lastTick.quote,
                pnl: profit,
                liveBarriers:
                  tracked.barrierHigh != null && tracked.barrierLow != null
                    ? { low: tracked.barrierLow, high: tracked.barrierHigh }
                    : null,
                liveMaxTicks: tracked.maxTicks,
              });
            if ((earlySell || barrierExit) && accuSellAllowed(profit) && Date.now() >= tracked.sellRetryAt) {
              tracked.sellRequested = true;
              // Distingue o motivo: perda na margem stop loss, lucro no TP
              // Stop, ou saída antecipada perto da barreira.
              tracked.closeReason =
                barrierExit && !earlySell
                  ? "barrier_exit"
                  : tracked.stopLoss != null && profit <= -tracked.stopLoss
                    ? "stop_loss"
                    : "take_profit";
              void sellContract(id).then((ok) => {
                if (!ok) {
                  tracked.sellRequested = false;
                  tracked.sellRetryAt = Date.now() + 5_000;
                }
              });
            }
          }
        }
        return;
      }

      openContractsRef.current.delete(id);
      // Atraso técnico mínimo antes da próxima abertura (anti-duplicata).
      nextOpenAtRef.current = Date.now() + REOPEN_DELAY_MS;
      lastCloseTickEpochRef.current = ticksRef.current[ticksRef.current.length - 1]?.epoch ?? null;
      if (msg.subscription?.id) socketRef.current?.fire({ forget: msg.subscription.id });

      const pnl = finalPnl ?? 0;
      const lost = pnl <= 0;
      resetDailyIfNeeded();
      // Precisão de 4 casas: lucros de 0,002 não podem ser arredondados para 2 casas.
      dailyStatsRef.current.totalPnl = round4(dailyStatsRef.current.totalPnl + pnl);
      statsRef.current = {
        totalPnl: round4(statsRef.current.totalPnl + pnl),
        consecutiveLosses: lost ? statsRef.current.consecutiveLosses + 1 : 0,
      };
      lastStakeRef.current = tracked.stake;
      lastWasLossRef.current = lost;
      setBusyBoth(false);
      const closeReason = tracked.closeReason;
      // Rótulos dinâmicos: mostram o TP Stop / Stop Loss configurados
      // (ex.: "TP Stop +0,21"), nunca valores fixos desatualizados.
      const closeLabel =
        closeReason != null
          ? closeReasonLabel(closeReason, {
              takeProfit: tracked.takeProfit ?? undefined,
              stopLoss: tracked.stopLoss ?? undefined,
              mode: tracked.mode === "accumulator" ? "accumulator" : "multiplier",
            })
          : "Fecho da Deriv";
      logDecision(
        "info",
        `Ordem fechada: ${lost ? "LOSS" : "WIN"} ${pnl >= 0 ? "+" : ""}${pnl.toFixed(3)} USD — ${closeLabel}${
          tracked.mode === "accumulator"
            ? ` — ${accumulatorTicksElapsed(ticksRef.current, tradesRef.current.find((t) => t.id === id)?.time ?? Date.now())} ticks decorridos`
            : ""
        }`,
      );
      notify(
        "close",
        lost ? "Ordem fechada — LOSS" : "Ordem fechada — WIN",
        `${pnl >= 0 ? "+" : ""}${pnl.toFixed(3)} USD — ${closeLabel}`,
        lost ? "warning" : "success",
      );
      // Atualiza o diário com o resultado final e o motivo do fecho.
      setJournal((rows) =>
        rows.map((j) =>
          j.id === id
            ? {
                ...j,
                pnl,
                status: lost ? ("LOSS" as const) : ("WIN" as const),
                closeReason,
                peakProfit: Math.max(j.peakProfit, tracked.peakProfit),
              }
            : j,
        ),
      );

      if (runningRef.current) {
        const { risk: r } = cfgRef.current;
        const upcoming = nextStake(r, tracked.stake, lost);
        const reason =
          stopReason(r, statsRef.current, upcoming) ?? dailyStopReason(r, dailyStatsRef.current.totalPnl);
        if (reason) {
          if (reason === "daily_profit_goal") setStopKind("daily_goal");
          else if (reason === "daily_loss_limit") setStopKind("daily_loss");
          logDecision("info", STOP_MESSAGES[reason]);
          stopBot(STOP_MESSAGES[reason]);
        } else if (lost && shouldPauseAfterLosses(statsRef.current.consecutiveLosses, r.maxConsecutiveLosses)) {
          // Pausa por perdas seguidas (não para a sessão): retoma sozinha após o cooldown.
          const until = pauseUntilMs(Date.now(), r.lossCooldownMinutes);
          setPaused(until);
          logDecision(
            "info",
            `Pausa após ${statsRef.current.consecutiveLosses} perdas seguidas — volta às ${new Date(until).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}`,
          );
        }
      }
    },
    [stopBot, sellContract, resetDailyIfNeeded, logDecision, setPaused, notify],
  );

  /**
   * Envia a proposta e a compra (caminho único de execução). O `busy` já
   * está ativo quando é chamado, por isso um retry nunca compra duas vezes.
   * Devolve true quando a ordem foi colocada, false quando foi abortada.
   * `meta` regista o contexto da entrada no diário (pontuação, IA).
   */
  const placeOrder = useCallback(
    async (
      tradeType: ContractType,
      signal: Signal,
      meta?: {
        score?: number | null;
        classification?: string | null;
        aiDecision?: string | null;
        aiConfidence?: number | null;
        aiReason?: string | null;
      },
    ): Promise<boolean> => {
      const sock = socketRef.current;
      if (!sock?.isOpen) throw new Error("Sem ligação à Deriv");
      const { contractMode: cm, contractCfg: cc, risk: r } = cfgRef.current;
      const stake = nextStake(r, lastStakeRef.current, lastWasLossRef.current);
      if (!runningRef.current) return false;
      const direction: ContractType =
        cm === "multiplier" ? (tradeType === "MULTUP" ? "CALL" : "PUT") : tradeType;
      const prop = await sock.send<ProposalResponse>(
        buildProposalParams({
          mode: cm,
          direction,
          stake,
          currency: currencyRef.current,
          symbol: symbolRef.current,
          contract: cc,
        }),
      );
      if (!runningRef.current || !prop.proposal) return false;
      const bought = await sock.send<BuyResponse>({ buy: prop.proposal.id, price: prop.proposal.ask_price });
      const b = bought.buy;
      if (!b) throw new Error("Compra não confirmada");
      const maxPayout = prop.proposal.contract_details?.maximum_payout ?? null;
      const maxTicks = prop.proposal.contract_details?.maximum_ticks ?? null;
      const tp = cm === "multiplier" ? cc.multTakeProfit : cm === "accumulator" ? cc.accuTakeProfit : null;
      const sl = cm === "multiplier" ? cc.multStopLoss : cm === "accumulator" ? cc.accuStopLoss : null;
      openContractsRef.current.set(b.contract_id, {
        stake: b.buy_price,
        mode: cm,
        symbol: symbolRef.current,
        takeProfit: tp,
        stopLoss: sl,
        barrierHigh: null,
        barrierLow: null,
        maxTicks,
        peakProfit: 0,
        lastProfit: null,
        declines: 0,
        closeReason: null,
        sellRetryAt: 0,
      });
      const after = num(b.balance_after);
      if (after != null) setBalance((prev) => (prev ? { ...prev, value: after } : prev));
      setTrades((rows) =>
        [
          {
            id: b.contract_id,
            time: b.purchase_time * 1000,
            symbol: symbolRef.current,
            type: tradeType,
            mode: cm,
            entry: null,
            exit: null,
            stake: b.buy_price,
            pnl: null,
            status: "OPEN" as const,
            maxPayout,
            barrierHigh: null,
            barrierLow: null,
            maxTicks,
            soldEarly: false,
            peakProfit: 0,
            sellPrice: null,
            entryReason: signal.reason,
            closeReason: null,
          },
          ...rows,
        ].slice(0, 200),
      );
      logDecision(
        "entry",
        `Ordem aberta: ${contractLabel(tradeType)} $${b.buy_price.toFixed(2)} — ${signal.reason}`,
      );
      notify(
        "open",
        `Ordem aberta — ${contractLabel(tradeType)} para cima`,
        `${symbolRef.current} · $${b.buy_price.toFixed(2)}${cm === "multiplier" ? ` · ×${cc.multiplier}` : ""} · ${new Date(b.purchase_time * 1000).toLocaleTimeString("pt-PT")}`,
        "success",
      );
      setJournal((rows) =>
        [
          {
            id: b.contract_id,
            at: b.purchase_time * 1000,
            symbol: symbolRef.current,
            mode: cm,
            direction: tradeType,
            stake: b.buy_price,
            score: meta?.score ?? null,
            classification: meta?.classification ?? null,
            aiDecision: meta?.aiDecision ?? null,
            aiConfidence: meta?.aiConfidence ?? null,
            aiReason: meta?.aiReason ?? null,
            peakProfit: 0,
            pnl: null,
            status: "OPEN" as const,
            closeReason: null,
          },
          ...rows,
        ].slice(0, 200),
      );
      sock.fire({ proposal_open_contract: 1, contract_id: b.contract_id, subscribe: 1 });
      return true;
    },
    [logDecision, notify],
  );

  /**
   * Ordem Sobe/Desce em minutos (M1/M2/M5) num mercado não OTC (Forex).
   * SÓ na conta Demo, uma de cada vez por símbolo, com a entrada base do
   * risco (nunca aumenta após perda). O fecho entra no mesmo caminho de
   * liquidação (`proposal_open_contract`) das outras ordens.
   */
  const forexBusyRef = useRef(false);
  const placeForexOrder = useCallback(
    async (args: {
      symbol: string;
      direction: "CALL" | "PUT";
      durationMin: 1 | 2 | 5;
      reason: string;
      candles: Candle[];
      confidence: number;
      canExecute: () => boolean;
    }): Promise<{ ok: boolean; message: string }> => {
      const sock = socketRef.current;
      if (modeRef.current !== "auth" || !sock?.isOpen) return { ok: false, message: "Ligue a conta Deriv primeiro." };
      if (envRef.current !== "demo") return { ok: false, message: "Forex só opera na conta Demo." };
      if (forexBusyRef.current || busyRef.current) return { ok: false, message: "Já há uma ordem a ser enviada." };
      if (!/^frx[A-Z]{6}$/.test(args.symbol) || !FOREX_DURATIONS.includes(args.durationMin))
        return { ok: false, message: "Mercado ou duração Forex inválidos." };
      const check = (): string | null => {
        if (!args.canExecute() || socketRef.current !== sock || !sock.isOpen || envRef.current !== "demo" || modeRef.current !== "auth")
          return "Entrada cancelada: bot parado, conta alterada ou vela atrasada.";
        if (!freshForexCandle(args.candles.at(-1)?.epoch ?? null, Math.floor(Date.now() / 1000)))
          return "Entrada ignorada: histórico M1 atrasado.";
        resetDailyIfNeeded();
        if (pausedUntilRef.current != null && !isPaused(pausedUntilRef.current, Date.now())) {
          setPaused(null);
          statsRef.current = { ...statsRef.current, consecutiveLosses: 0 };
        }
        if (statsRef.current.consecutiveLosses >= cfgRef.current.risk.maxConsecutiveLosses && pausedUntilRef.current == null)
          setPaused(pauseUntilMs(Date.now(), cfgRef.current.risk.lossCooldownMinutes));
        if (tradesRef.current.some((t) => t.status === "OPEN" && !openContractsRef.current.has(t.id))) return "A sincronizar a operação aberta.";
        const open = [...openContractsRef.current.values()];
        return forexRiskReason({
          risk: cfgRef.current.risk, stats: statsRef.current, dailyPnl: dailyStatsRef.current.totalPnl,
          balance: balanceRef.current?.value ?? null, openStakes: open.map((c) => c.stake),
          sameSymbolOpen: open.some((c) => c.symbol === args.symbol),
          paused: isPaused(pausedUntilRef.current, Date.now()),
        });
      };
      const blocked = check();
      if (blocked) return { ok: false, message: blocked };
      const stake = cfgRef.current.risk.stake;
      forexBusyRef.current = true;
      setBusyBoth(true);
      try {
        const verdict = await confirmTrade({ data: {
          symbol: args.symbol, strategy: "forex_m1_confluence", mode: "rise_fall", tradeType: args.direction,
          signal: { contractType: args.direction, confidence: args.confidence, reason: args.reason.slice(0, 200), duration: args.durationMin },
          market: summarizeTicks(args.candles.slice(-100).map((c) => ({ quote: c.close, pipSize: 5 })), 100),
          forex: { durationMin: args.durationMin, candlesM1: args.candles.slice(-300) },
          recentResults: tradesRef.current.filter((t) => t.symbol === args.symbol && t.status !== "OPEN").slice(0, 10)
            .map((t) => ({ type: t.type, result: t.status as "WIN" | "LOSS", pnl: t.pnl ?? 0 })),
          consecutiveLosses: statsRef.current.consecutiveLosses,
        } });
        if (verdict.failed || verdict.decision !== args.direction || verdict.confidence < cfgRef.current.aiMinConfidence)
          return { ok: false, message: `IA: entrada ignorada — ${verdict.reason}` };
        const afterAi = check();
        if (afterAi) return { ok: false, message: afterAi };
        const prop = await sock.send<ProposalResponse>({
          proposal: 1,
          amount: stake,
          basis: "stake",
          currency: currencyRef.current,
          underlying_symbol: args.symbol,
          contract_type: args.direction,
          duration: args.durationMin,
          duration_unit: "m",
        });
        if (!prop.proposal) return { ok: false, message: "A Deriv não devolveu proposta." };
        const beforeBuy = check();
        if (beforeBuy || stake !== cfgRef.current.risk.stake) return { ok: false, message: beforeBuy ?? "Entrada cancelada: configuração alterada." };
        if (!Number.isFinite(prop.proposal.ask_price) || prop.proposal.ask_price > stake)
          return { ok: false, message: "Preço da proposta acima da entrada autorizada." };
        const bought = await sock.send<BuyResponse>({ buy: prop.proposal.id, price: prop.proposal.ask_price });
        const b = bought.buy;
        if (!b) return { ok: false, message: "Compra não confirmada." };
        openContractsRef.current.set(b.contract_id, {
          stake: b.buy_price,
          mode: "rise_fall",
          symbol: args.symbol,
          takeProfit: null,
          stopLoss: null,
          barrierHigh: null,
          barrierLow: null,
          maxTicks: null,
          peakProfit: 0,
          lastProfit: null,
          declines: 0,
          closeReason: null,
          sellRetryAt: 0,
        });
        const after = num(b.balance_after);
        if (after != null) {
          if (balanceRef.current) balanceRef.current = { ...balanceRef.current, value: after };
          setBalance((prev) => (prev ? { ...prev, value: after } : prev));
        }
        setTrades((rows) =>
          [
            {
              id: b.contract_id,
              time: b.purchase_time * 1000,
              symbol: args.symbol,
              type: args.direction as ContractType,
              mode: "rise_fall" as ContractMode,
              entry: null,
              exit: null,
              stake: b.buy_price,
              pnl: null,
              status: "OPEN" as const,
              maxPayout: null,
              barrierHigh: null,
              barrierLow: null,
              maxTicks: null,
              soldEarly: false,
              peakProfit: 0,
              sellPrice: null,
              entryReason: args.reason,
              closeReason: null,
            },
            ...rows,
          ].slice(0, 200),
        );
        const label = `${args.direction === "CALL" ? "Sobe" : "Desce"} M${args.durationMin}`;
        setJournal((rows) => [{
          id: b.contract_id, at: b.purchase_time * 1000, symbol: args.symbol, mode: "rise_fall" as const,
          direction: args.direction, stake: b.buy_price, score: args.confidence, classification: "Confluência M1",
          aiDecision: verdict.decision, aiConfidence: verdict.confidence, aiReason: verdict.reason,
          peakProfit: 0, pnl: null, status: "OPEN" as const, closeReason: null,
        }, ...rows].slice(0, 200));
        logDecision("entry", `Forex Demo: ${label} ${args.symbol} $${b.buy_price.toFixed(2)} — ${args.reason}`);
        notify("open", `Ordem aberta — ${label}`, `${args.symbol} · $${b.buy_price.toFixed(2)}`, "success");
        sock.fire({ proposal_open_contract: 1, contract_id: b.contract_id, subscribe: 1 });
        return { ok: true, message: `${label} aberta em ${args.symbol} — ID ${b.contract_id} — IA ${verdict.confidence}%` };
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Falha ao abrir a ordem";
        logDecision("info", `Forex recusado pela Deriv: ${msg}`);
        return { ok: false, message: msg };
      } finally {
        forexBusyRef.current = false;
        setBusyBoth(false);
      }
    },
    [logDecision, notify, resetDailyIfNeeded],
  );

  // ---------- trading decision on each tick
  const maybeTrade = useCallback(async () => {
    if (!runningRef.current || busyRef.current || forexBusyRef.current || modeRef.current !== "auth") return;
    const sock = socketRef.current;
    if (!sock?.isOpen) return;
    const {
      strategy: s,
      minConfidence: mc,
      analysisWindow: w,
      risk: r,
      aiConfirm: useAi,
      aiMinConfidence: aiMin,
      contractMode: cm,
      contractCfg: cc,
    } = cfgRef.current;
    const now = Date.now();

    // 1. Janela de horário: fora dela, não abre novas operações.
    if (r.scheduleEnabled && !withinSchedule(r.scheduleStart, r.scheduleEnd)) {
      logDecision("skip", `Fora do horário (${r.scheduleStart}–${r.scheduleEnd})`);
      return;
    }

    // 2. Meta diária: para o dia ao atingir.
    resetDailyIfNeeded();
    const daily = dailyStopReason(r, dailyStatsRef.current.totalPnl);
    if (daily) {
      if (daily === "daily_profit_goal") setStopKind("daily_goal");
      else setStopKind("daily_loss");
      logDecision("info", STOP_MESSAGES[daily]);
      stopBot(STOP_MESSAGES[daily]);
      return;
    }

    // 3. Pausa por perdas seguidas: retoma sozinha quando o cooldown expirar.
    if (pausedUntilRef.current != null) {
      if (isPaused(pausedUntilRef.current, now)) {
        logDecision(
          "skip",
          `Em pausa após perdas seguidas — volta às ${new Date(pausedUntilRef.current).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}`,
        );
        return;
      }
      setPaused(null);
      statsRef.current = { ...statsRef.current, consecutiveLosses: 0 };
      logDecision("info", "Pausa terminada — a retomar com o contador de perdas a zero");
    }

    // 4. Dados defasados: sem ticks novos, não operar.
    if (now - lastTickAtRef.current > STALE_TICK_MS) {
      setTicksStale(true);
      logDecision("skip", "Dados defasados — sem ticks recentes");
      return;
    }
    setTicksStale(false);

    // 5. Contexto de mercado (regime + volatilidade) — SÓ para os modos COM
    // análise. No Multiplicador não há análise nenhuma: a entrada é imediata
    // e não espera por dados de mercado acumulados.
    // (O `analyzeMarket` corre dentro do ramo dos restantes modos, abaixo.)

    // 5b. Filtro de qualidade: ligação, simultâneas e sincronização.
    if (statusRef.current !== "connected") {
      logDecision("skip", "Ligação instável — a aguardar ligação à Deriv");
      return;
    }
    if (!canOpenNewTrade(openContractsRef.current.size, r.maxOpenTrades)) {
      logDecision("skip", `Já há ${openContractsRef.current.size} operação(ões) aberta(s) — limite atingido`);
      return;
    }
    if (tradesRef.current.some((t) => t.status === "OPEN" && !openContractsRef.current.has(t.id))) {
      logDecision("skip", "A sincronizar a operação aberta…");
      return;
    }

    // 6. Decisão de entrada — separada por modo, sem vazamento entre modos.
    let tradeType: ContractType = "CALL";
    let signal: Signal = { contractType: null, confidence: 0, reason: "", duration: 0 };

    if (cm === "multiplier") {
      // Multiplicador: ENTRADA IMEDIATA, sem análise nenhuma. Com o bot
      // ligado e sem posição aberta, abre MULTUP na hora — sem pontuação,
      // sem veredito da IA, sem esperar sinal, sem confiança mínima. A IA
      // só acompanha a posição aberta (o Guardian gere o fecho).
      // O único atraso é técnico: 1,5s após um fecho (anti-duplicata).
      if (now < nextOpenAtRef.current) return;
      tradeType = "MULTUP";
      signal = {
        contractType: "MULTUP",
        confidence: 100,
        reason: "Entrada imediata — Multiplicador (sem análise)",
        duration: 0,
      };
      setLastSignal(signal);
    } else {
      // Restantes modos: filtros determinísticos + sinal da estratégia + IA a confirmar.
      const ctx = analyzeMarket(ticksRef.current);
      if (!ctx.enoughData) {
        logDecision("skip", "A recolher dados de mercado…");
        return;
      }
      if (s === "bollinger" || s === "momentum") {
        const rg = regimeGate(s, ctx);
        if (!rg.ok) {
          logDecision("skip", rg.reason);
          return;
        }
      }
      const vg = volatilityGate(ctx);
      if (!vg.ok) {
        logDecision("skip", vg.reason);
        return;
      }
      signal = analyze(s, ticksRef.current, w, cc.tickDuration, {
        symbol: symbolRef.current,
        growthRate: cc.growthRate,
        stake: r.stake,
        takeProfit: cc.accuTakeProfit,
      });
      setLastSignal(signal);
      if (!passesFilter(signal, mc) || !signal.contractType) {
        logDecision(
          "skip",
          signal.contractType ? `Sinal ${signal.confidence}% abaixo do mínimo ${mc}%` : signal.reason,
        );
        return;
      }
      // O sinal tem de ser do tipo do modo de contrato selecionado.
      if (cm === "accumulator" && signal.contractType !== "ACCU") return;
      if (
        cm === "accumulator" &&
        !isFreshTickForEntry(
          ticksRef.current[ticksRef.current.length - 1]?.epoch ?? null,
          lastCloseTickEpochRef.current,
        )
      ) {
        logDecision("skip", "Acumulador: à espera de um tick novo para entrar");
        return;
      }
      if (cm === "digit" && signal.contractType !== "DIGITEVEN" && signal.contractType !== "DIGITODD")
        return;
      if (cm === "rise_fall" && signal.contractType !== "CALL" && signal.contractType !== "PUT") return;
      tradeType = signal.contractType;

      const stake = nextStake(r, lastStakeRef.current, lastWasLossRef.current);
      const reason = stopReason(r, statsRef.current, stake);
      if (reason) {
        logDecision("info", STOP_MESSAGES[reason]);
        stopBot(STOP_MESSAGES[reason]);
        return;
      }
      if (useAi && !canAskAi(aiRejectedAtRef.current, Date.now())) return;

      setBusyBoth(true);
      try {
        if (useAi) {
          setAiThinking(true);
          const contractInfo: {
            takeProfit?: number;
            stopLoss?: number;
            multiplier?: number;
            growthRate?: number;
          } = {};
          if (cm === "accumulator") {
            contractInfo.takeProfit = cc.accuTakeProfit;
            contractInfo.stopLoss = cc.accuStopLoss;
            contractInfo.growthRate = cc.growthRate;
          }
          const verdict = await confirmTrade({
            data: {
              symbol: symbolRef.current,
              strategy: s,
              mode: cm,
              // Acumulador: a IA analisa SÓ este símbolo — o scope vai no
              // pedido e o prompt do servidor proíbe outros Volatility.
              ...(cm === "accumulator"
                ? { scope: `Só ${symbolRef.current} — não analisar outros Volatility` }
                : {}),
              tradeType,
              signal: {
                contractType: signal.contractType,
                confidence: signal.confidence,
                reason: signal.reason,
                duration: signal.duration,
              },
              contract: contractInfo,
              market: summarizeTicks(ticksRef.current),
              recentResults: tradesRef.current
                .filter((t) => t.status !== "OPEN")
                .slice(0, 10)
                .map((t) => ({ type: t.type, result: t.status as "WIN" | "LOSS", pnl: t.pnl ?? 0 })),
              consecutiveLosses: statsRef.current.consecutiveLosses,
            },
          }).catch(
            (e): AiVerdict => ({
              decision: "SKIP",
              confidence: 0,
              reason: e instanceof Error ? e.message : "IA indisponível",
              failed: true,
            }),
          );
          setAiThinking(false);
          setLastAiVerdict({ ...verdict, at: Date.now(), asked: tradeType });
          if (verdict.failed) {
            // IA offline (sem chave Groq / indisponível): NÃO bloquear a
            // entrada — fallback para o sinal local, que já passou nos
            // filtros do modo (passesFilter + confiança mínima). Nunca
            // apresentar isto como veredito da IA: o log e o painel dizem
            // "IA offline — entrada pelo sinal local".
            setAiOffline(true);
            if (!aiOfflineAllows(signal, mc)) {
              logDecision("skip", `IA offline (${verdict.reason}) — sinal local abaixo do mínimo ${mc}%`);
              setBusyBoth(false);
              return;
            }
            logDecision("info", `IA offline (${verdict.reason}) — entrada pelo sinal local`);
          } else if (!aiAllows(signal, verdict, aiMin, tradeType)) {
            setAiOffline(false);
            aiRejectedAtRef.current = Date.now();
            logDecision(
              "skip",
              `IA recusou (${verdict.confidence}% < mínimo ${aiMin}%) — ${verdict.reason}`,
            );
            setBusyBoth(false);
            return;
          } else {
            setAiOffline(false);
          }
          aiRejectedAtRef.current = null;
        }
        if (!runningRef.current) {
          setBusyBoth(false);
          return;
        }
        const placed = await placeOrder(tradeType, signal);
        if (!placed) setBusyBoth(false);
      } catch (e) {
        setAiThinking(false);
        setBusyBoth(false);
        toast.error(e instanceof Error ? e.message : "Falha ao enviar ordem");
      }
      return;
    }

    // Multiplicador: verificações finais (travas de risco, não análise) e compra imediata.
    const stake = nextStake(r, lastStakeRef.current, lastWasLossRef.current);
    const reason = stopReason(r, statsRef.current, stake);
    if (reason) {
      logDecision("info", STOP_MESSAGES[reason]);
      stopBot(STOP_MESSAGES[reason]);
      return;
    }
    if (!runningRef.current) {
      return;
    }
    // O `busy` já tem de estar ativo quando placeOrder corre — um retry nunca compra duas vezes.
    setBusyBoth(true);
    try {
      const placed = await placeOrder(tradeType, signal, {
        score: null,
        classification: null,
        aiDecision: "MULTUP (imediata — sem análise)",
        aiConfidence: null,
        aiReason: "Entrada imediata no Multiplicador — a IA só acompanha a posição aberta",
      });
      if (!placed) setBusyBoth(false);
    } catch (e) {
      setBusyBoth(false);
      toast.error(e instanceof Error ? e.message : "Falha ao enviar ordem");
    }
  }, [stopBot, resetDailyIfNeeded, logDecision, setPaused, placeOrder]);

  // ---------- message router
  const onMessage = useCallback(
    (msg: DerivResponse) => {
      if (msg.error && msg.msg_type !== "ping") {
        if (msg.msg_type === "tick" || msg.msg_type === "history") toast.error(msg.error.message);
        return;
      }
      switch (msg.msg_type) {
        case "history": {
          const h = (msg as HistoryResponse).history;
          const pip = (msg as HistoryResponse).pip_size ?? 2;
          if (!h || (msg.echo_req as { ticks_history?: string }).ticks_history !== symbolRef.current) return;
          const pts: TickPoint[] = h.prices.map((q, i) => ({ quote: q, epoch: h.times[i] ?? 0, pipSize: pip }));
          ticksRef.current = pts.slice(-MAX_TICKS);
          setTicks(ticksRef.current);
          lastTickAtRef.current = Date.now();
          setLastTickAt(lastTickAtRef.current);
          break;
        }
        case "tick": {
          const t = msg.tick;
          if (!t || t.symbol !== symbolRef.current) return;
          const last = ticksRef.current[ticksRef.current.length - 1];
          if (last && last.epoch >= t.epoch) return;
          lastTickAtRef.current = Date.now();
          setLastTickAt(lastTickAtRef.current);
          ticksRef.current = [...ticksRef.current, { quote: t.quote, epoch: t.epoch, pipSize: t.pip_size }].slice(
            -MAX_TICKS,
          );
          setTicks(ticksRef.current);
          if (runningRef.current) void maybeTrade();
          else
            setLastSignal(
              analyze(
                cfgRef.current.strategy,
                ticksRef.current,
                cfgRef.current.analysisWindow,
                cfgRef.current.contractCfg.tickDuration,
                {
                  symbol: symbolRef.current,
                  growthRate: cfgRef.current.contractCfg.growthRate,
                  stake: cfgRef.current.risk.stake,
                  takeProfit: cfgRef.current.contractCfg.accuTakeProfit,
                },
              ),
            );
          break;
        }
        case "balance": {
          const b = (msg as BalanceResponse).balance;
          if (b) {
            currencyRef.current = b.currency || currencyRef.current;
            const v = num(b.balance);
            if (v != null) setBalance({ value: v, currency: b.currency });
          }
          break;
        }
        case "proposal_open_contract":
          handleContract(msg as ProposalOpenContractResponse);
          break;
      }
    },
    [handleContract, maybeTrade],
  );

  const subscribeMarket = useCallback((sock: DerivSocket, sym: string) => {
    sock.fire({ ticks_history: sym, count: 200, end: "latest", style: "ticks" });
    sock.fire({ ticks: sym, subscribe: 1 });
  }, []);

  /**
   * Multiplicadores do símbolo: aplica logo a lista estática verificada
   * (fallback) e trava o multiplicador configurado nela; depois pergunta à
   * Deriv (`contracts_for`, público, sem autenticação) a lista real do
   * símbolo e atualiza o painel — se a Deriv não responder, fica a lista
   * estática, que já é a lista real verificada para estes símbolos.
   */
  const refreshMultipliers = useCallback(async (sock: DerivSocket, sym: string) => {
    const fallback = multipliersForSymbol(sym);
    setMultipliers(fallback);
    setContractCfg((c) => ({ ...c, multiplier: clampMultiplier(c.multiplier, fallback) }));
    try {
      const res = await sock.send<ContractsForResponse>({ contracts_for: sym });
      const mult = res.contracts_for?.available?.find((a) => a.contract_type === "MULTUP");
      const range = mult?.multiplier_range;
      if (Array.isArray(range) && range.length > 0) {
        const list = [...range].sort((a, b) => a - b);
        setMultipliers(list);
        setContractCfg((c) => ({ ...c, multiplier: clampMultiplier(c.multiplier, list) }));
      }
    } catch {
      /* sem resposta da Deriv: mantém a lista estática verificada */
    }
  }, []);

  const openSocket = useCallback(
    (getUrl: () => Promise<string>, nextMode: "public" | "auth") => {
      socketRef.current?.close();
      setPing(null);
      const sock: DerivSocket = new DerivSocket({
        getUrl,
        onStatus: setStatus,
        onPing: setPing,
        onError: (m) => toast.error(m),
        onOpen: () => {
          subscribeMarket(sock, symbolRef.current);
          void refreshMultipliers(sock, symbolRef.current);
          if (nextMode === "auth") {
            sock.fire({ balance: 1, subscribe: 1 });
            // Re-attach to contracts still open after a reconnect.
            openContractsRef.current.forEach((_, id) =>
              sock.fire({ proposal_open_contract: 1, contract_id: id, subscribe: 1 }),
            );
          }
        },
      });
      sock.subscribe(onMessage);
      socketRef.current = sock;
      modeRef.current = nextMode;
      setMode(nextMode);
      void sock.connect();
    },
    [onMessage, refreshMultipliers, subscribeMarket],
  );

  const connectPublic = useCallback(() => {
    openSocket(async () => DERIV_PUBLIC_WS, "public");
  }, [openSocket]);

  // Live market data from the start, without login.
  useEffect(() => {
    connectPublic();
    return () => socketRef.current?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectAccount = useCallback(
    async (targetEnv: AccountType = env) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const data = await loadServerAccounts();
        setAppId(data.appId);
        setAccounts(data.accounts);
        const match =
          data.accounts.find((acc) => acc.account_type === targetEnv && acc.status === "active") ??
          data.accounts.find((acc) => acc.account_type === targetEnv);
        if (!match) {
          const msg =
            targetEnv === "demo"
              ? "Não encontrámos uma conta Demo nesta credencial."
              : "Não encontrámos uma Conta Real nesta credencial.";
          setAuthError(msg);
          toast.error(msg);
          return;
        }
        setAccount(match);
        currencyRef.current = match.currency || "USD";
        setBalance({ value: num(match.balance) ?? 0, currency: match.currency });
        openSocket(() => requestOtpUrl(match.account_id), "auth");
        toast.success(`Ligado à conta ${targetEnv === "demo" ? "Demo" : "Real"} ${match.account_id}`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Falha na autenticação";
        setAuthError(msg);
        toast.error(msg);
      } finally {
        setAuthBusy(false);
      }
    },
    [env, loadServerAccounts, openSocket, requestOtpUrl],
  );

  // Keep both Demo and Real balances fresh while logged in (the active one is also live via WebSocket).
  const authed = mode === "auth" && account != null;
  useEffect(() => {
    if (!authed) return;
    const id = setInterval(() => {
      loadServerAccounts()
        .then((data) => {
          setAppId(data.appId);
          setAccounts(data.accounts);
        })
        .catch(() => {});
    }, ACCOUNTS_REFRESH_MS);
    return () => clearInterval(id);
  }, [authed, loadServerAccounts]);

  /** Balance per account type: live value for the active account, last REST value for the other. */
  const balances = useMemo(() => {
    const pick = (type: AccountType) => {
      const acc = accounts.find((x) => x.account_type === type && x.status === "active") ??
        accounts.find((x) => x.account_type === type);
      if (!acc) return null;
      const live = account?.account_id === acc.account_id && balance ? balance.value : null;
      return { accountId: acc.account_id, currency: acc.currency, value: live ?? num(acc.balance) ?? 0 };
    };
    return { demo: pick("demo"), real: pick("real") };
  }, [accounts, account, balance]);

  const disconnectAccount = useCallback(() => {
    stopBot();
    setAccount(null);
    setAccounts([]);
    setAuthError(null);
    setBalance(null);
    connectPublic();
  }, [connectPublic, stopBot]);

  const changeEnv = useCallback(
    (next: AccountType) => {
      if (runningRef.current) return;
      setEnv(next);
      if (modeRef.current === "auth") void connectAccount(next);
    },
    [connectAccount],
  );

  const setSymbol = useCallback(
    (sym: string) => {
      if (runningRef.current) return;
      symbolRef.current = sym;
      setSymbolState(sym);
      ticksRef.current = [];
      setTicks([]);
      // A lista de multiplicadores muda com o símbolo: aplica já a lista
      // estática e trava o multiplicador nela; a lista ao vivo vem a seguir.
      const allowed = multipliersForSymbol(sym);
      setMultipliers(allowed);
      setContractCfg((c) => ({ ...c, multiplier: clampMultiplier(c.multiplier, allowed) }));
      const sock = socketRef.current;
      if (sock?.isOpen) {
        sock.fire({ forget_all: "ticks" });
        subscribeMarket(sock, sym);
        void refreshMultipliers(sock, sym);
      }
    },
    [refreshMultipliers, subscribeMarket],
  );

  /** Muda o modo de contrato; troca a estratégia para uma compatível quando preciso. */
  const setContractMode = useCallback(
    (m: ContractMode) => {
      if (runningRef.current) return;
      setContractModeState(m);
      const compatible = STRATEGIES_BY_MODE[m];
      if (!compatible.includes(strategy)) {
        const first = compatible[0];
        if (first) setStrategy(first);
      }
    },
    [strategy],
  );

  const startErrors = useMemo(
    () =>
      validateStart({
        appId,
        connected: status === "connected",
        authenticated: mode === "auth" && account != null,
        risk,
      }),
    [appId, status, mode, account, risk],
  );

  const startBot = useCallback(() => {
    if (startErrors.length) {
      toast.error(startErrors[0]);
      return false;
    }
    resetDailyIfNeeded();
    setStopKind(null);
    statsRef.current = { totalPnl: 0, consecutiveLosses: 0 };
    lastStakeRef.current = null;
    lastWasLossRef.current = false;
    runningRef.current = true;
    setRunning(true);
    toast.success("Victoria IA em execução");
    return true;
  }, [startErrors, resetDailyIfNeeded]);

  const killSwitch = useCallback(() => {
    runningRef.current = false;
    setRunning(false);
    setBusyBoth(false);
    socketRef.current?.close();
    socketRef.current = null;
    modeRef.current = "off";
    setMode("off");
    setPing(null);
    toast.error("Kill-switch ativado: ordens canceladas e ligação interrompida.", {
      description: "Contratos já abertos na Deriv terminam no prazo normal.",
    });
  }, []);

  const resetSession = useCallback(() => {
    if (runningRef.current) return;
    setTrades([]);
    statsRef.current = { totalPnl: 0, consecutiveLosses: 0 };
  }, []);

  /** Limpa o histórico (operações + diário), incluindo o guardado no navegador. */
  const clearHistory = useCallback(() => {
    if (runningRef.current) return;
    setTrades([]);
    setJournal([]);
    clearTrades();
    statsRef.current = { totalPnl: 0, consecutiveLosses: 0 };
  }, []);

  const stats = useMemo(() => {
    const closed = trades.filter((t) => t.status !== "OPEN");
    const wins = closed.filter((t) => t.status === "WIN").length;
    const losses = closed.length - wins;
    const pnl = closed.reduce((a, t) => a + (t.pnl ?? 0), 0);
    const todayKey = dayKeyLocal();
    const dailyPnl = round4(
      closed
        .filter((t) => dayKeyLocal(new Date(t.time)) === todayKey)
        .reduce((a, t) => a + (t.pnl ?? 0), 0),
    );
    return {
      total: closed.length,
      wins,
      losses,
      winRate: closed.length ? (wins / closed.length) * 100 : 0,
      pnl: round4(pnl),
      dailyPnl,
      open: trades.length - closed.length,
    };
  }, [trades]);

  /** Dentro da janela de horário configurada (ou sem horário definido). */
  const inSchedule = !risk.scheduleEnabled || withinSchedule(risk.scheduleStart, risk.scheduleEnd);

  /** Estado atual do bot em linguagem clara (para o painel de estado). */
  const openTrade = trades.find((t) => t.status === "OPEN");
  const botStatus = useMemo(() => {
    if (!running) {
      if (stopKind === "daily_goal") return "Meta batida";
      if (stopKind === "daily_loss") return "Perda do dia atingida";
      return "Parado";
    }
    if (pausedUntil != null && Date.now() < pausedUntil) return "Em pausa (cooldown)";
    if (!inSchedule) return "Fora do horário";
    if (ticksStale) return "Dados defasados";
    if (busy) return "Em operação…";
    if (contractMode === "multiplier") {
      // No Multiplicador nunca há "analisando" nem "à procura de sinal":
      // a entrada é imediata — ou está a abrir, ou a acompanhar a posição.
      if (openTrade) {
        const p = openTrade.pnl;
        return p != null && p < 0 ? "Aguardando recuperação" : "Acompanhando posição";
      }
      return "A abrir ordem…";
    }
    if (contractMode === "accumulator") {
      // Acumulador: ou está a crescer dentro da faixa, ou à procura da faixa estreita.
      if (openTrade) {
        const p = openTrade.pnl;
        return p != null && p < 0 ? "Acumulador aberto — a recuperar" : "Acumulador a crescer";
      }
      if (aiThinking) return "IA a analisar o Acumulador…";
      return "À procura de faixa estreita";
    }
    if (aiThinking) return "IA a analisar…";
    return "À procura de sinal";
  }, [running, stopKind, pausedUntil, inSchedule, ticksStale, busy, aiThinking, contractMode, openTrade]);

  /** Snapshot of the dashboard sent with every chat message so the AI can give concrete advice. */
  const getAiContext = useCallback(
    () => ({
      ligado: mode === "auth" && account != null,
      contaAtiva: account ? { tipo: account.account_type, id: account.account_id } : null,
      saldos: balances,
      roboEmExecucao: running,
      estadoBot: botStatus,
      ativo: symbol,
      /** Escopo de análise: um só símbolo — no Acumulador, só o símbolo do acumulador. */
      escopoAnalise: analysisScope.label,
      modoOperacao: operationMode,
      estrategia: strategy,
      confiancaMinima: minConfidence,
      janelaAnalise: analysisWindow,
      pontuacaoAtual: lastScore,
      diario: journalSummary,
      confirmacaoIA: { ativa: aiConfirm, confiancaMinima: aiMinConfidence, ultimoVeredito: lastAiVerdict, offline: aiOffline },
      gestaoRisco: risk,
      pausaAte: pausedUntil,
      modoContrato: contractMode,
      contrato: contractCfg,
      metaDiaria: { lucroDoDia: stats.dailyPnl, meta: risk.dailyProfitGoal, perdaMaximaDia: risk.dailyLossLimit },
      dentroDoHorario: inSchedule,
      dadosDefasados: ticksStale,
      estatisticas: stats,
      sinalAtual: lastSignal,
      ultimasDecisoes: decisionLog.slice(0, 5).map((d) => ({ tipo: d.kind, motivo: d.reason })),
      ultimasOperacoes: trades.slice(0, 15).map((t) => ({ tipo: t.type, investido: t.stake, lp: t.pnl, estado: t.status })),
      mercado: summarizeTicks(ticksRef.current, 30),
    }),
    [
      mode,
      account,
      balances,
      running,
      botStatus,
      symbol,
      analysisScope,
      operationMode,
      strategy,
      minConfidence,
      analysisWindow,
      aiConfirm,
      aiMinConfidence,
      lastAiVerdict,
      aiOffline,
      risk,
      pausedUntil,
      contractMode,
      contractCfg,
      stats,
      lastSignal,
      decisionLog,
      trades,
      inSchedule,
      ticksStale,
    ],
  );

  return {
    appId,
    authError,
    env,
    changeEnv,
    status,
    ping,
    mode,
    account,
    accounts,
    balances,
    balance,
    authBusy,
    connectAccount: () => connectAccount(),
    disconnectAccount,
    reconnect: () => (account ? connectAccount() : connectPublic()),
    symbol,
    setSymbol,
    ticks,
    analysisScope,
    lastTickAt,
    ticksStale,
    strategy,
    setStrategy,
    operationMode,
    setOperationMode,
    minConfidence,
    setMinConfidence,
    analysisWindow,
    setAnalysisWindow,
    risk,
    setRisk,
    contractMode,
    setContractMode,
    contractCfg,
    setContractCfg,
    multipliers,
    inSchedule,
    running,
    busy,
    botStatus,
    decisionLog,
    notifications,
    unreadNotifications,
    markNotificationsRead,
    clearNotifications,
    browserNotifyEnabled,
    setBrowserNotifyEnabled,
    soundEnabled,
    setSoundEnabled,
    openPositionUpdatedAt,
    pausedUntil,
    startBot,
    stopBot: () => stopBot("Bot parado."),
    killSwitch,
    resetSession,
    clearHistory,
    startErrors,
    trades,
    stats,
    lastSignal,
    aiConfirm,
    setAiConfirm,
    aiMinConfidence,
    setAiMinConfidence,
    lastAiVerdict,
    aiOffline,
    aiThinking,
    lastScore,
    journal,
    journalSummary,
    getAiContext,
    placeForexOrder,
  };
}

export type VictoriaBot = ReturnType<typeof useVictoriaBot>;
