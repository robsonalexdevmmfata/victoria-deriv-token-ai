import type { ConnectionStatus, DerivResponse } from "./types";

type Listener = (msg: DerivResponse) => void;

interface Pending {
  resolve: (msg: DerivResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DerivSocketOptions {
  /** Called on every (re)connect: returns a fresh URL (OTP URLs are single-use). */
  getUrl: () => Promise<string>;
  onStatus?: (status: ConnectionStatus) => void;
  onPing?: (ms: number) => void;
  onError?: (message: string) => void;
  /** Called after each successful open, to (re)send subscriptions. */
  onOpen?: () => void;
}

const PING_INTERVAL_MS = 5_000;
const STALE_AFTER_MS = 20_000;
const MAX_BACKOFF_MS = 15_000;
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Thin, reconnecting wrapper around the Deriv WebSocket.
 * - req_id based request/response promises
 * - ping/latency every 5s, forced reconnect when the stream goes stale
 * - exponential backoff, fetching a new URL (OTP) on every attempt
 */
export class DerivSocket {
  private ws: WebSocket | null = null;
  private reqId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<Listener>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private lastMessageAt = 0;
  private closedByUser = false;
  private status: ConnectionStatus = "disconnected";

  constructor(private opts: DerivSocketOptions) {}

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<void> {
    this.closedByUser = false;
    this.clearReconnect();
    this.setStatus(this.attempts > 0 ? "reconnecting" : "connecting");
    let url: string;
    try {
      url = await this.opts.getUrl();
    } catch (e) {
      this.opts.onError?.(e instanceof Error ? e.message : "Falha ao obter ligação");
      this.scheduleReconnect();
      return;
    }
    if (this.closedByUser) return;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.attempts = 0;
      this.lastMessageAt = Date.now();
      this.setStatus("connected");
      this.startPing();
      this.opts.onOpen?.();
    };

    ws.onmessage = (event) => {
      this.lastMessageAt = Date.now();
      let msg: DerivResponse;
      try {
        msg = JSON.parse(String(event.data)) as DerivResponse;
      } catch {
        return;
      }
      if (msg.req_id != null) {
        const p = this.pending.get(msg.req_id);
        // Subscription streams keep the same req_id; only resolve the first reply.
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(msg.req_id);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg);
        }
      }
      this.listeners.forEach((l) => l(msg));
    };

    ws.onerror = () => {
      /* onclose follows and handles reconnect */
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.stopPing();
      this.rejectAll("Ligação fechada");
      this.ws = null;
      if (this.closedByUser) {
        this.setStatus("disconnected");
      } else {
        this.scheduleReconnect();
      }
    };
  }

  /** Send a request and resolve with its first response (or reject on API error). */
  send<T extends DerivResponse = DerivResponse>(payload: Record<string, unknown>): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Sem ligação à Deriv"));
    }
    const req_id = this.reqId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req_id);
        reject(new Error("A Deriv não respondeu a tempo"));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(req_id, { resolve: resolve as (m: DerivResponse) => void, reject, timer });
      this.ws!.send(JSON.stringify({ ...payload, req_id }));
    });
  }

  /** Fire-and-forget send (used for subscriptions handled by listeners). */
  fire(payload: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  close(): void {
    this.closedByUser = true;
    this.clearReconnect();
    this.stopPing();
    this.rejectAll("Ligação encerrada");
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
    this.attempts = 0;
    this.setStatus("disconnected");
  }

  private setStatus(s: ConnectionStatus) {
    if (this.status === s) return;
    this.status = s;
    this.opts.onStatus?.(s);
  }

  private startPing() {
    this.stopPing();
    const doPing = () => {
      if (Date.now() - this.lastMessageAt > STALE_AFTER_MS) {
        this.ws?.close();
        return;
      }
      const started = performance.now();
      this.send({ ping: 1 })
        .then(() => this.opts.onPing?.(Math.round(performance.now() - started)))
        .catch(() => {});
    };
    doPing();
    this.pingTimer = setInterval(doPing, PING_INTERVAL_MS);
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private scheduleReconnect() {
    if (this.closedByUser) return;
    this.setStatus("reconnecting");
    const delay = Math.min(1000 * 2 ** this.attempts, MAX_BACKOFF_MS);
    this.attempts++;
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private rejectAll(reason: string) {
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    });
    this.pending.clear();
  }
}
