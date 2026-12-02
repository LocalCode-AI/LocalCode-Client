import { signal } from "@preact/signals";

// Notifications from the operating system while LocalCode is in the background: a turn finished,
// or a permission question waits. They only ever name the chat (or the agent), never what was
// said, since a notification can show on a locked screen. Events close together become one
// notification, and a click brings the window forward (src-tauri/src/notify.rs) and opens the chat.
// The switch is kept in this window, like the theme.

/** failed: a run of an automation ended with an error (src/state/automations.ts). */
export type NotifyKind = "done" | "waiting" | "failed";
export interface NotifyEvent { kind: NotifyKind; chatId: string }
/** What a notification may say about a chat: its title, and the agent for a chat with another agent. */
export interface ChatInfo { title: string; agent?: string }

/** The plugin (tauri-plugin-notification), or a fake in tests. */
export interface NotifyApi {
  granted(): Promise<boolean>;
  /** Asks the system; true when allowed. */
  request(): Promise<boolean>;
  show(n: { id: number; title: string; body: string }): void;
  /** A click on a notification this app showed, by its id. */
  onClick(cb: (id: number) => void): void;
}

/** Events within this window go out as one notification. */
export const BATCH_MS = 1500;
const TITLE_MAX = 60;
/** Clicks are remembered for this many notifications; older ones open nothing. */
const KEEP_TARGETS = 50;

const KEY = "localcode.notifications";

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* not kept: the next start has them on */ }
};

/** On unless turned off. */
export const notificationsOn = signal<boolean>(read(KEY) !== "off");

export function setNotifications(on: boolean): void {
  notificationsOn.value = on;
  write(KEY, on ? "on" : "off");
}

/** A title on one short line, without control characters (a terminal title may carry some). */
function clean(title: string): string {
  // eslint-disable-next-line no-control-regex
  const t = title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return "New chat";
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t;
}

const chats = (n: number) => `${n} chat${n === 1 ? "" : "s"}`;

/** The one notification for a batch of events; a click on it opens `chatId`. */
export function compose(events: NotifyEvent[], info: (chatId: string) => ChatInfo): { title: string; body: string; chatId: string } {
  // Each chat once, with its newest event, in the order they last happened.
  const last = new Map<string, NotifyKind>();
  for (const e of events) { last.delete(e.chatId); last.set(e.chatId, e.kind); }
  const all = [...last];
  const waiting = all.filter(([, k]) => k === "waiting").map(([id]) => id);
  // A failed run is a finished one that went wrong: counted with the done, and named first.
  const failed = all.filter(([, k]) => k === "failed").map(([id]) => id);
  const done = all.filter(([, k]) => k !== "waiting").map(([id]) => id);
  const chatId = waiting[0] ?? failed[0] ?? done[done.length - 1];
  let body: string;
  if (all.length === 1) {
    const c = info(chatId);
    const title = clean(c.title);
    body = failed.length ? `Stopped with an error in ${title}`
      : done.length ? `Done in ${title}`
      : c.agent ? `${c.agent} is waiting for your answer in ${title}`
      : `${title} is waiting for your answer`;
  } else if (!waiting.length) {
    body = failed.length ? `Done in ${chats(done.length)}, ${failed.length} with an error` : `Done in ${chats(done.length)}`;
  } else if (!done.length) {
    body = `${chats(waiting.length)} are waiting for your answer`;
  } else {
    body = `${chats(waiting.length)} ${waiting.length === 1 ? "is" : "are"} waiting for your answer, ${done.length} done`;
  }
  return { title: "LocalCode", body, chatId };
}

interface Deps {
  api: NotifyApi | null;
  enabled: () => boolean;
  /** The window is in front and visible: you see it happen anyway. */
  focused: () => boolean;
  info: (chatId: string) => ChatInfo;
  open: (chatId: string) => void;
}

/** Collects events while the window is in the background and shows them, one notification per batch. */
export class Notifier {
  private queue: NotifyEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly targets = new Map<number, string>();
  private nextId = 1;
  /** The system's answer, asked once per run. */
  private allowed: Promise<boolean> | null = null;

  constructor(private readonly deps: Deps) {
    deps.api?.onClick((id) => {
      const chat = this.targets.get(id);
      if (chat) deps.open(chat);
    });
  }

  push(e: NotifyEvent): void {
    const { api, enabled, focused } = this.deps;
    if (!api || !enabled() || focused()) return;
    this.queue.push(e);
    this.timer ??= setTimeout(() => void this.flush(), BATCH_MS);
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const events = this.queue;
    this.queue = [];
    const { api, enabled, focused, info } = this.deps;
    // Back at the window meanwhile, or turned off: no longer news.
    if (!api || !events.length || !enabled() || focused()) return;
    if (!(await this.permitted(api))) return;
    const n = compose(events, info);
    const id = this.nextId++;
    this.targets.set(id, n.chatId);
    if (this.targets.size > KEEP_TARGETS) this.targets.delete(this.targets.keys().next().value!);
    try {
      api.show({ id, title: n.title, body: n.body });
    } catch (e) {
      console.warn("notification failed:", e);
    }
  }

  private permitted(api: NotifyApi): Promise<boolean> {
    this.allowed ??= (async () => {
      try {
        return (await api.granted()) || (await api.request());
      } catch {
        return false;
      }
    })();
    return this.allowed;
  }
}

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The plugin's JS API, loaded only in the desktop app. */
async function tauriNotify(): Promise<NotifyApi | null> {
  if (!inTauri()) return null;
  const n = await import("@tauri-apps/plugin-notification");
  return {
    granted: () => n.isPermissionGranted(),
    request: async () => (await n.requestPermission()) === "granted",
    show: ({ id, title, body }) => n.sendNotification({ id, title, body }),
    onClick: (cb) => {
      void n.onAction((e) => {
        if (e.actionId === "tap" && typeof e.notification?.id === "number") cb(e.notification.id);
      }).catch((err) => console.warn("notification clicks are not available:", err));
    },
  };
}

const windowFocused = () => typeof document !== "undefined" && document.hasFocus() && document.visibilityState === "visible";

let notifier: Notifier | null = null;

/** Starts the notifications; `info` and `open` come from the app state. Call once at startup. */
export async function initNotifications(opts: { info: (chatId: string) => ChatInfo; open: (chatId: string) => void; api?: NotifyApi | null }): Promise<void> {
  let api: NotifyApi | null = null;
  try {
    api = opts.api !== undefined ? opts.api : await tauriNotify();
  } catch (e) {
    console.warn("notifications are not available:", e);
  }
  notifier = new Notifier({ api, enabled: () => notificationsOn.value, focused: windowFocused, info: opts.info, open: opts.open });
}

/** A turn finished, or a question waits, in chat `chatId`. */
export function notifyEvent(e: NotifyEvent): void {
  notifier?.push(e);
}
