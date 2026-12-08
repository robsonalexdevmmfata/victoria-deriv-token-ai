// Typed shapes for the Deriv Options API (REST + WebSocket) messages this app uses.
// Reference: https://developers.deriv.com/llms.txt — symbol field is `underlying_symbol`.
// Contract types: Rise/Fall (CALL/PUT), Digit (DIGITEVEN/DIGITODD), Accumulator
// (ACCU) and Multipliers (MULTUP/MULTDOWN). Tick durations 1–10t confirmed via
// contracts_for for every Volatility symbol (R_10…R_100, 1HZ10V…1HZ100V).

export type AccountType = "demo" | "real";

export interface DerivAccount {
  account_id: string;
  /** REST returns a decimal string, e.g. "9836.90". */
  balance: number | string;
  currency: string;
  group: string;
  status: "active" | "inactive";
  account_type: AccountType;
}

export interface DerivRestError {
  status: number;
  code: string;
  message: string;
}

export interface DerivWsError {
  code: string;
  message: string;
}

interface BaseResponse<T extends string> {
  msg_type: T;
  req_id?: number;
  echo_req: Record<string, unknown>;
  error?: DerivWsError;
  subscription?: { id: string };
}

export interface Tick {
  epoch: number;
  quote: number;
  pip_size: number;
  symbol?: string;
  ask?: number;
  bid?: number;
  id?: string;
}

export interface TickResponse extends BaseResponse<"tick"> {
  tick?: Tick;
}

export interface HistoryResponse extends BaseResponse<"history"> {
  history?: { prices: number[]; times: number[] };
  pip_size?: number;
}

export interface BalanceResponse extends BaseResponse<"balance"> {
  balance?: { balance: number; currency: string; loginid: string; id?: string };
}

export interface PingResponse extends BaseResponse<"ping"> {
  ping?: "pong";
}

export type ContractType = "CALL" | "PUT" | "DIGITEVEN" | "DIGITODD" | "ACCU" | "MULTUP" | "MULTDOWN";

/** Limit order: fecha o contrato quando a condição é atingida (só MULTUP/MULTDOWN e ACCU). */
export interface LimitOrder {
  /** Lucro em USD que fecha o contrato automaticamente. */
  take_profit?: number;
  /** Perda em USD que fecha o contrato automaticamente. */
  stop_loss?: number;
}

export interface ProposalRequest {
  proposal: 1;
  amount: number;
  basis: "stake" | "payout";
  contract_type: ContractType;
  currency: string;
  /** Duração — só para contratos com vencimento (CALL/PUT/DIGIT). ACCU e MULT não têm duração. */
  duration?: number;
  duration_unit?: "t" | "s" | "m";
  underlying_symbol: string;
  /** Taxa de crescimento do Acumulador: 0.01–0.05 (1%–5%). */
  growth_rate?: number;
  /** Multiplicador (ex.: 100–1000). Só MULTUP/MULTDOWN. */
  multiplier?: number;
  /** Duração do cancelamento (ex.: "5m", "60m"). Só MULTUP/MULTDOWN. */
  cancellation?: string;
  limit_order?: LimitOrder;
}

export interface ProposalResponse extends BaseResponse<"proposal"> {
  proposal?: {
    id: string;
    ask_price: number;
    payout: number;
    spot: number;
    spot_time: number;
    longcode: string;
    date_start: number;
    /** Detalhes do contrato (presente no ACCU): payout máximo, nº máx. de ticks, barreira. */
    contract_details?: {
      maximum_payout?: number;
      maximum_ticks?: number;
      tick_size_barrier?: number;
      ticks_stayed_in?: number;
    };
  };
}

export interface BuyResponse extends BaseResponse<"buy"> {
  buy?: {
    contract_id: number;
    buy_price: number;
    balance_after: number;
    payout: number;
    longcode: string;
    purchase_time: number;
    transaction_id: number;
  };
}

/** Resposta do `sell` (venda antecipada): price 0 = vender ao preço de mercado. */
export interface SellResponse extends BaseResponse<"sell"> {
  sell?: {
    balance_after: number;
    sold_for: number;
    transaction_id: number;
  };
}
export interface OpenContract {
  contract_id?: number;
  contract_type?: string;
  underlying_symbol?: string;
  buy_price?: string | number;
  entry_spot?: string | number | null;
  exit_spot?: string | number | null;
  /** Valor atual do contrato (MULT/ACCU). */
  current_value?: string | number;
  /** Preço de venda atual (MULT/ACCU). */
  bid_price?: string | number;
  profit?: string | number;
  is_sold?: 0 | 1;
  is_expired?: 0 | 1;
  status?: "open" | "sold" | "won" | "lost" | "cancelled" | null;
  /** Preço de venda final do contrato vendido (Deriv). */
  sell_price?: string | number;
  /** Barreiras reais do Acumulador (presentes no ACCU): preços absolutos. */
  high_barrier?: string | number;
  low_barrier?: string | number;
}

export interface ProposalOpenContractResponse extends BaseResponse<"proposal_open_contract"> {
  proposal_open_contract?: OpenContract;
}

/** Item de contrato devolvido pelo `contracts_for` (ex.: MULTUP com a sua gama de multiplicadores). */
export interface ContractsForAvailable {
  contract_type: string;
  /** Multiplicadores válidos do contrato (só MULTUP/MULTDOWN). */
  multiplier_range?: number[];
  [key: string]: unknown;
}

/** Resposta do `contracts_for`: contratos disponíveis para um símbolo, sem autenticação. */
export interface ContractsForResponse extends BaseResponse<"contracts_for"> {
  contracts_for?: { available?: ContractsForAvailable[] };
}

export type DerivResponse =
  | TickResponse
  | HistoryResponse
  | BalanceResponse
  | PingResponse
  | ProposalResponse
  | BuyResponse
  | SellResponse
  | ProposalOpenContractResponse
  | ContractsForResponse
  | BaseResponse<"forget" | "forget_all">;

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting";
