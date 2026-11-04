// Typed shapes for the Deriv Options API (REST + WebSocket) messages this app uses.
// Reference: https://developers.deriv.com/llms.txt — symbol field is `underlying_symbol`.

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

export type ContractType = "CALL" | "PUT" | "DIGITEVEN" | "DIGITODD";

export interface ProposalRequest {
  proposal: 1;
  amount: number;
  basis: "stake" | "payout";
  contract_type: ContractType;
  currency: string;
  duration: number;
  duration_unit: "t" | "s" | "m";
  underlying_symbol: string;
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

export interface OpenContract {
  contract_id?: number;
  contract_type?: string;
  underlying_symbol?: string;
  buy_price?: string | number;
  entry_spot?: string | number | null;
  exit_spot?: string | number | null;
  profit?: string | number;
  is_sold?: 0 | 1;
  is_expired?: 0 | 1;
  status?: "open" | "sold" | "won" | "lost" | "cancelled" | null;
}

export interface ProposalOpenContractResponse extends BaseResponse<"proposal_open_contract"> {
  proposal_open_contract?: OpenContract;
}

export type DerivResponse =
  | TickResponse
  | HistoryResponse
  | BalanceResponse
  | PingResponse
  | ProposalResponse
  | BuyResponse
  | ProposalOpenContractResponse
  | BaseResponse<"forget" | "forget_all">;

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting";
