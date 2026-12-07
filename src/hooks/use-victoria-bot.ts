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
  DerivAccount,
  DerivResponse,
  HistoryResponse,
  ProposalOpenContractResponse,
  ProposalResponse,
  SellResponse,
} from "@/lib/deriv/types";
import {
  buildProposalParams,
  DEFAULT_CONTRACT_CONFIG,
  mapSignalToContract,
  shouldEarlySell,
  type ContractConfig,
  type ContractMode,
} from "@/lib/bot/contracts";
import { analyze, passesFilter, STRATEGIES_BY_MODE, type PricePoint, type Signal, type StrategyId } from "@/lib/bot/strategies";
import {
  dailyStopReason,
  dayKeyLocal,
  DEFAULT_RISK,
  nextStake,
  stopReason,
  STOP_MESSAGES,
  validateStart,
  withinSchedule,
  type RiskConfig,
} from "@/lib/bot/risk";
import { aiAllows, canAskAi, summarizeTicks, type AiVerdict } from "@/lib/bot/ai";
import { confirmTrade } from "@/lib/ai/trade-confirm.functions";

const ACCOUNTS_REFRESH_MS = 30_000;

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
  /** true quando o contrato foi vendido antecipado pelo bot (TP/SL). */
  soldEarly: boolean;
}

const MAX_TICKS = 300;

const round2 = (n: number) => Math.round(n * 100) / 100;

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
  const [authBusy, setAuthBusy] = useState(false);
  /** Último erro de ligação, exibido no cabeçalho (além do toast). */
  const [authError, setAuthError] = useState<string | null>(null);

  // --- AI (Groq) confirmation
  const [aiConfirm, setAiConfirm] = useState(true);
  const [aiMinConfidence, setAiMinConfidence] = useState(70);
  const [lastAiVerdict, setLastAiVerdict] = useState<(AiVerdict & { at: number; asked: string }) | null>(null);
  const [aiThinking, setAiThinking] = useState(false);

  // --- market
  const [symbol, setSymbolState] = useState("R_100");
  const [ticks, setTicks] = useState<TickPoint[]>([]);

  // --- strategy & risk
  const [strategy, setStrategy] = useState<StrategyId>("bollinger");
  const [minConfidence, setMinConfidence] = useState(75);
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

  // --- bot
  const [running, setRunning] = useState(false);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [lastSignal, setLastSignal] = useState<Signal | null>(null);
  const [busy, setBusy] = useState(false);

  // refs mirrored for the socket callbacks
  const socketRef = useRef<DerivSocket | null>(null);
  const symbolRef = useRef(symbol);
  const ticksRef = useRef<TickPoint[]>([]);
  const modeRef = useRef(mode);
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
        takeProfit: number | null;
        stopLoss: number | null;
        sellRequested?: boolean;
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

  /** Venda antecipada de um contrato aberto (MULT/ACCU): price 0 = vender ao preço de mercado. */
  const sellContract = useCallback(async (contractId: number) => {
    const sock = socketRef.current;
    if (!sock?.isOpen) return;
    try {
      await sock.send<SellResponse>({ sell: contractId, price: 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao vender o contrato");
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
      const entry = num(c.entry_spot);
      const exit = num(c.exit_spot);
      const profit = num(c.profit);
      const sold = c.is_sold === 1;

      setTrades((rows) =>
        rows.map((r) =>
          r.id === id
            ? {
                ...r,
                entry: entry ?? r.entry,
                exit: exit ?? r.exit,
                pnl: profit ?? r.pnl,
                status: sold ? ((profit ?? 0) > 0 ? "WIN" : "LOSS") : "OPEN",
                soldEarly: sold ? (tracked.sellRequested ?? false) : r.soldEarly,
              }
            : r,
        ),
      );

      // Contrato ainda aberto: venda antecipada (MULT/ACCU) quando bater o TP ou o SL.
      if (!sold) {
        if (
          profit != null &&
          tracked.mode !== "rise_fall" &&
          tracked.mode !== "digit" &&
          !tracked.sellRequested
        ) {
          const { contractCfg: cc } = cfgRef.current;
          if (shouldEarlySell(profit, tracked.takeProfit, tracked.stopLoss, cc.earlySell)) {
            tracked.sellRequested = true;
            void sellContract(id);
          }
        }
        return;
      }

      openContractsRef.current.delete(id);
      if (msg.subscription?.id) socketRef.current?.fire({ forget: msg.subscription.id });

      const pnl = profit ?? 0;
      const lost = pnl <= 0;
      resetDailyIfNeeded();
      dailyStatsRef.current.totalPnl = round2(dailyStatsRef.current.totalPnl + pnl);
      statsRef.current = {
        totalPnl: Math.round((statsRef.current.totalPnl + pnl) * 100) / 100,
        consecutiveLosses: lost ? statsRef.current.consecutiveLosses + 1 : 0,
      };
      lastStakeRef.current = tracked.stake;
      lastWasLossRef.current = lost;
      setBusyBoth(false);

      if (runningRef.current) {
        const { risk: r } = cfgRef.current;
        const upcoming = nextStake(r, tracked.stake, lost);
        const reason =
          stopReason(r, statsRef.current, upcoming) ?? dailyStopReason(r, dailyStatsRef.current.totalPnl);
        if (reason) stopBot(STOP_MESSAGES[reason]);
      }
    },
    [stopBot, sellContract, resetDailyIfNeeded],
  );

  // ---------- trading decision on each tick
  const maybeTrade = useCallback(async () => {
    if (!runningRef.current || busyRef.current || modeRef.current !== "auth") return;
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

    // Janela de horário: fora dela, não abre novas operações.
    if (r.scheduleEnabled && !withinSchedule(r.scheduleStart, r.scheduleEnd)) return;

    // Meta diária: para o dia ao atingir.
    resetDailyIfNeeded();
    const daily = dailyStopReason(r, dailyStatsRef.current.totalPnl);
    if (daily) {
      stopBot(STOP_MESSAGES[daily]);
      return;
    }

    const signal = analyze(s, ticksRef.current, w, cc.tickDuration);
    setLastSignal(signal);
    if (!passesFilter(signal, mc) || !signal.contractType) return;

    // O sinal tem de ser do tipo do modo de contrato selecionado.
    if (cm === "accumulator" && signal.contractType !== "ACCU") return;
    if (cm === "digit" && signal.contractType !== "DIGITEVEN" && signal.contractType !== "DIGITODD") return;
    if (
      (cm === "rise_fall" || cm === "multiplier") &&
      signal.contractType !== "CALL" &&
      signal.contractType !== "PUT"
    )
      return;

    const tradeType: ContractType =
      cm === "multiplier" ? mapSignalToContract(signal.contractType as "CALL" | "PUT", cm) : signal.contractType;

    const stake = nextStake(r, lastStakeRef.current, lastWasLossRef.current);
    const reason = stopReason(r, statsRef.current, stake);
    if (reason) {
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
        if (cm === "multiplier") {
          contractInfo.takeProfit = cc.multTakeProfit;
          contractInfo.stopLoss = cc.multStopLoss;
          contractInfo.multiplier = cc.multiplier;
        }
        if (cm === "accumulator") {
          contractInfo.takeProfit = cc.accuTakeProfit;
          contractInfo.growthRate = cc.growthRate;
        }
        const verdict = await confirmTrade({
          data: {
            symbol: symbolRef.current,
            strategy: s,
            mode: cm,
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
        if (!aiAllows(signal, verdict, aiMin, tradeType)) {
          aiRejectedAtRef.current = Date.now();
          setBusyBoth(false);
          return;
        }
        aiRejectedAtRef.current = null;
      }
      if (!runningRef.current) {
        setBusyBoth(false);
        return;
      }
      const prop = await sock.send<ProposalResponse>(
        buildProposalParams({
          mode: cm,
          direction: signal.contractType,
          stake,
          currency: currencyRef.current,
          symbol: symbolRef.current,
          contract: cc,
        }),
      );
      if (!runningRef.current || !prop.proposal) {
        setBusyBoth(false);
        return;
      }
      const bought = await sock.send<BuyResponse>({ buy: prop.proposal.id, price: prop.proposal.ask_price });
      const b = bought.buy;
      if (!b) throw new Error("Compra não confirmada");
      const maxPayout = prop.proposal.contract_details?.maximum_payout ?? null;
      const tp = cm === "multiplier" ? cc.multTakeProfit : cm === "accumulator" ? cc.accuTakeProfit : null;
      const sl = cm === "multiplier" ? cc.multStopLoss : null;
      openContractsRef.current.set(b.contract_id, { stake: b.buy_price, mode: cm, takeProfit: tp, stopLoss: sl });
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
            soldEarly: false,
          },
          ...rows,
        ].slice(0, 200),
      );
      sock.fire({ proposal_open_contract: 1, contract_id: b.contract_id, subscribe: 1 });
    } catch (e) {
      setAiThinking(false);
      setBusyBoth(false);
      toast.error(e instanceof Error ? e.message : "Falha ao enviar ordem");
    }
  }, [stopBot, resetDailyIfNeeded]);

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
          break;
        }
        case "tick": {
          const t = msg.tick;
          if (!t || t.symbol !== symbolRef.current) return;
          const last = ticksRef.current[ticksRef.current.length - 1];
          if (last && last.epoch >= t.epoch) return;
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
    [onMessage, subscribeMarket],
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
      const sock = socketRef.current;
      if (sock?.isOpen) {
        sock.fire({ forget_all: "ticks" });
        subscribeMarket(sock, sym);
      }
    },
    [subscribeMarket],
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

  const stats = useMemo(() => {
    const closed = trades.filter((t) => t.status !== "OPEN");
    const wins = closed.filter((t) => t.status === "WIN").length;
    const losses = closed.length - wins;
    const pnl = closed.reduce((a, t) => a + (t.pnl ?? 0), 0);
    const todayKey = dayKeyLocal();
    const dailyPnl = round2(
      closed
        .filter((t) => dayKeyLocal(new Date(t.time)) === todayKey)
        .reduce((a, t) => a + (t.pnl ?? 0), 0),
    );
    return {
      total: closed.length,
      wins,
      losses,
      winRate: closed.length ? (wins / closed.length) * 100 : 0,
      pnl: Math.round(pnl * 100) / 100,
      dailyPnl,
      open: trades.length - closed.length,
    };
  }, [trades]);

  /** Dentro da janela de horário configurada (ou sem horário definido). */
  const inSchedule = !risk.scheduleEnabled || withinSchedule(risk.scheduleStart, risk.scheduleEnd);

  /** Snapshot of the dashboard sent with every chat message so the AI can give concrete advice. */
  const getAiContext = useCallback(
    () => ({
      ligado: mode === "auth" && account != null,
      contaAtiva: account ? { tipo: account.account_type, id: account.account_id } : null,
      saldos: balances,
      roboEmExecucao: running,
      ativo: symbol,
      estrategia: strategy,
      confiancaMinima: minConfidence,
      janelaAnalise: analysisWindow,
      confirmacaoIA: { ativa: aiConfirm, confiancaMinima: aiMinConfidence, ultimoVeredito: lastAiVerdict },
      gestaoRisco: risk,
      modoContrato: contractMode,
      contrato: contractCfg,
      metaDiaria: { lucroDoDia: stats.dailyPnl, meta: risk.dailyProfitGoal, perdaMaximaDia: risk.dailyLossLimit },
      dentroDoHorario: inSchedule,
      estatisticas: stats,
      sinalAtual: lastSignal,
      ultimasOperacoes: trades.slice(0, 15).map((t) => ({ tipo: t.type, investido: t.stake, lp: t.pnl, estado: t.status })),
      mercado: summarizeTicks(ticksRef.current, 30),
    }),
    [
      mode,
      account,
      balances,
      running,
      symbol,
      strategy,
      minConfidence,
      analysisWindow,
      aiConfirm,
      aiMinConfidence,
      lastAiVerdict,
      risk,
      contractMode,
      contractCfg,
      stats,
      lastSignal,
      trades,
      inSchedule,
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
    strategy,
    setStrategy,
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
    inSchedule,
    running,
    busy,
    startBot,
    stopBot: () => stopBot("Bot parado."),
    killSwitch,
    resetSession,
    startErrors,
    trades,
    stats,
    lastSignal,
    aiConfirm,
    setAiConfirm,
    aiMinConfidence,
    setAiMinConfidence,
    lastAiVerdict,
    aiThinking,
    getAiContext,
  };
}

export type VictoriaBot = ReturnType<typeof useVictoriaBot>;
