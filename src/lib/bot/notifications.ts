/**
 * notifications.ts — Central de notificações da Victoria IA.
 *
 * Quando o bot abre ou fecha uma ordem, o utilizador é avisado por três vias:
 * 1. Toast imediato na tela (sonner).
 * 2. Central de notificações (sino no cabeçalho, com contador de não lidas
 *    e histórico persistido no localStorage — sem serviços externos).
 * 3. Notificação do navegador (Notification API), para avisar mesmo com o
 *    utilizador noutra aba — só dispara se ele ativar e der permissão.
 * Opcional: som (bip via WebAudio) e vibração no telemóvel, com toggle.
 *
 * Nada disto usa serviços externos de push nem WhatsApp — só o próprio
 * app/navegador. Nenhum dado sai do aparelho do utilizador.
 */

export type NotificationKind = "open" | "close" | "info";

export interface AppNotification {
  id: number;
  at: number;
  kind: NotificationKind;
  title: string;
  body: string;
  read: boolean;
}

export const NOTIFICATIONS_STORAGE_KEY = "victoria-notifications";
export const BROWSER_NOTIFY_STORAGE_KEY = "victoria-notify-browser";
export const SOUND_NOTIFY_STORAGE_KEY = "victoria-notify-sound";
/** Máximo de notificações guardadas no histórico local. */
export const MAX_NOTIFICATIONS = 100;

export interface NotificationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const memoryStorage = (): NotificationStorage => {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
  };
};

/** localStorage no navegador; em testes/SSR, um armazenamento em memória. */
export function notificationStorage(): NotificationStorage {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* sem acesso ao localStorage */
  }
  return memoryStorage();
}

/** Adiciona uma notificação ao topo da lista (máx. 100), sem mutar a original. */
export function appendNotification(
  list: AppNotification[],
  n: Omit<AppNotification, "id" | "read"> & { id?: number; read?: boolean },
): AppNotification[] {
  const nextId = list.length > 0 ? Math.max(...list.map((x) => x.id)) + 1 : 1;
  const entry: AppNotification = { id: n.id ?? nextId, read: n.read ?? false, ...n };
  return [entry, ...list].slice(0, MAX_NOTIFICATIONS);
}

export function loadNotifications(storage: NotificationStorage = notificationStorage()): AppNotification[] {
  try {
    const raw = storage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is AppNotification =>
          typeof x === "object" &&
          x !== null &&
          typeof (x as AppNotification).id === "number" &&
          typeof (x as AppNotification).title === "string",
      )
      .slice(0, MAX_NOTIFICATIONS);
  } catch {
    return [];
  }
}

export function saveNotifications(
  list: AppNotification[],
  storage: NotificationStorage = notificationStorage(),
): void {
  try {
    storage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_NOTIFICATIONS)));
  } catch {
    /* armazenamento indisponível: o histórico fica só em memória */
  }
}

export function countUnread(list: AppNotification[]): number {
  return list.filter((n) => !n.read).length;
}

export function markAllRead(list: AppNotification[]): AppNotification[] {
  return list.map((n) => ({ ...n, read: true }));
}

export function loadStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = notificationStorage().getItem(key);
    if (raw == null) return fallback;
    return raw === "1";
  } catch {
    return fallback;
  }
}

export function saveStoredFlag(key: string, value: boolean): void {
  try {
    notificationStorage().setItem(key, value ? "1" : "0");
  } catch {
    /* sem armazenamento */
  }
}

/** Pede permissão para notificações do navegador (tem de ser chamado num gesto do utilizador). */
export async function requestBrowserPermission(): Promise<NotificationPermission | "unsupported"> {
  try {
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "granted" || Notification.permission === "denied") {
      return Notification.permission;
    }
    return await Notification.requestPermission();
  } catch {
    return "unsupported";
  }
}

export function browserNotificationsSupported(): boolean {
  try {
    return typeof Notification !== "undefined";
  } catch {
    return false;
  }
}

/** Mostra a notificação do sistema (só funciona com permissão concedida). */
export function sendBrowserNotification(title: string, body: string): boolean {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
    const n = new Notification(title, { body, tag: "victoria-ia", silent: true });
    // Fechar sozinha ao fim de alguns segundos (alguns navegadores não fecham).
    window.setTimeout(() => n.close(), 8_000);
    return true;
  } catch {
    return false;
  }
}

let audioCtx: AudioContext | null = null;

/** Bip curto (880 Hz, 0,09 s) via WebAudio — sem ficheiros externos. */
export function playBeep(): boolean {
  try {
    if (typeof window === "undefined" || !("AudioContext" in window || "webkitAudioContext" in window)) {
      return false;
    }
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.1);
    return true;
  } catch {
    return false;
  }
}

/** Vibração curta no telemóvel (sem efeito no desktop). */
export function vibrate(pattern: number | number[] = 120): boolean {
  try {
    if (typeof navigator === "undefined" || !("vibrate" in navigator)) return false;
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}
