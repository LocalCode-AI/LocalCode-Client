import { signal } from "@preact/signals";
import { activeId, chats } from "./app";
import { showNote } from "./ui";

// The terminal panel under the chat: the user's own shell, one per tab, in the folder of the chat
// it was opened from (its worktree when it has one). The shells belong to the app's shell process
// (src-tauri/src/terminal.rs), not to this page: a reload finds them still running and draws their
// output again. The agent never sees them: nothing here goes over ACP.

export interface TermInfo {
  id: number;
  cwd: string;
  label: string;
  /** The shell's program name, such as pwsh or zsh. */
  shell: string;
  exited: boolean;
  code: number | null;
}

/** All output kept of a terminal, and the number of its last piece. */
export interface Backlog { seq: number; text: string }

/** Where the shells run: the app (Tauri), the dev bridge, or a fake in tests. */
export interface TermBackend {
  /** Resolves once output and exits are heard, so nothing is missed. */
  ready: Promise<void>;
  open(cwd: string | null, label: string, cols: number, rows: number): Promise<TermInfo>;
  write(id: number, data: string): Promise<void>;
  resize(id: number, cols: number, rows: number): Promise<void>;
  close(id: number): Promise<void>;
  list(): Promise<TermInfo[]>;
  attach(id: number): Promise<Backlog>;
  onData(cb: (id: number, seq: number, data: string) => void): void;
  onExit(cb: (id: number, code: number | null) => void): void;
}

/** The terminals, in tab order. */
export const terminals = signal<TermInfo[]>([]);
/** The tab on screen. */
export const activeTerm = signal<number | null>(null);
/** Whether the panel shows. */
export const terminalOpen = signal(false);
/** Whether the tab on screen has text selected (for "Send selection to chat"). */
export const termSelection = signal(false);

// ── Height ────────────────────────────────────────────────────────────────

export const TERM_DEFAULT_PX = 260;
export const TERM_MIN_PX = 120;
/** The chat keeps at least this much of the window above the panel. */
export const CHAT_MIN_PX = 200;
const HEIGHT_KEY = "localcode.terminalHeight";

/** The tallest the panel may be in a window this tall. */
export const maxTermHeight = (windowPx: number): number => Math.max(TERM_MIN_PX, windowPx - CHAT_MIN_PX);

export const clampTermHeight = (px: number, windowPx = typeof window === "undefined" ? 900 : window.innerHeight): number =>
  Math.round(Math.min(maxTermHeight(windowPx), Math.max(TERM_MIN_PX, Number.isFinite(px) ? px : TERM_DEFAULT_PX)));

function storedHeight(): number {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY));
    return v ? clampTermHeight(v) : TERM_DEFAULT_PX;
  } catch { return TERM_DEFAULT_PX; }
}

/** The panel's height in px, remembered per computer (a view preference). */
export const terminalHeight = signal(storedHeight());

/** Sets the height live while the edge is dragged; `save` writes it down when the drag ends. */
export function setTerminalHeight(px: number, save = true): void {
  terminalHeight.value = clampTermHeight(px);
  if (!save) return;
  try {
    if (terminalHeight.value === TERM_DEFAULT_PX) localStorage.removeItem(HEIGHT_KEY);
    else localStorage.setItem(HEIGHT_KEY, String(terminalHeight.value));
  } catch { /* the usual height next start */ }
}

// ── Backend ───────────────────────────────────────────────────────────────

let backend: TermBackend | null | undefined;
const dataCbs: Array<(id: number, seq: number, data: string) => void> = [];

/** Tests put a fake in; null means there is nowhere to run a shell. */
export function setTermBackend(b: TermBackend | null): void {
  backend = b;
  if (b) b.onData((id, seq, data) => { for (const cb of dataCbs) cb(id, seq, data); });
  if (b) b.onExit(exited);
}

function theBackend(): TermBackend | null {
  if (backend === undefined) setTermBackend(defaultBackend());
  return backend ?? null;
}

/** Whether this window can run a terminal at all. */
export const terminalAvailable = (): boolean => theBackend() !== null;

/** Output of any terminal as it comes (termView.ts draws it); returns the cleanup. */
export function onTermData(cb: (id: number, seq: number, data: string) => void): () => void {
  dataCbs.push(cb);
  return () => { const i = dataCbs.indexOf(cb); if (i >= 0) dataCbs.splice(i, 1); };
}

export const termWrite = (id: number, data: string): Promise<void> => theBackend()?.write(id, data).catch(() => {}) ?? Promise.resolve();
export const termResize = (id: number, cols: number, rows: number): Promise<void> => theBackend()?.resize(id, cols, rows).catch(() => {}) ?? Promise.resolve();
export const termAttach = (id: number): Promise<Backlog> => theBackend()?.attach(id) ?? Promise.reject(new Error(NO_TERMINAL));

const NO_TERMINAL = "The terminal needs the LocalCode app.";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function exited(id: number, code: number | null): void {
  terminals.value = terminals.value.map((t) => (t.id === id ? { ...t, exited: true, code } : t));
}

// ── Tabs ──────────────────────────────────────────────────────────────────

const base = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase() === b.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();

/**
 * Where a terminal for chat `chatId` starts and what its tab says: the chat's folder, or its
 * worktree (named by its branch); a quick chat, which has no folder, and no chat at all: home.
 */
export function placeFor(chatId: string | null): { cwd: string | null; label: string } {
  const chat = chatId ? chats.value.find((c) => c.id === chatId) : undefined;
  if (!chat || chat.kind === "chat" || !chat.cwd) return { cwd: null, label: "Home" };
  if (chat.worktree) return { cwd: chat.cwd, label: chat.worktree.branch };
  return { cwd: chat.cwd, label: base(chat.cwd) };
}

/** Opens a new terminal for chat `chatId` (the open chat by default) and shows it. */
export async function newTerminal(chatId: string | null = activeId.value): Promise<TermInfo | null> {
  const b = theBackend();
  if (!b) { showNote(NO_TERMINAL); return null; }
  const place = placeFor(chatId);
  let info: TermInfo;
  try {
    await b.ready;
    info = await b.open(place.cwd, place.label, 80, 24);
  } catch (e) {
    showNote(errText(e), 4000);
    return null;
  }
  if (place.cwd && !samePath(place.cwd, info.cwd)) showNote("That folder is gone, so the terminal opened in your home folder", 4000);
  terminals.value = [...terminals.value.filter((t) => t.id !== info.id), info];
  activeTerm.value = info.id;
  terminalOpen.value = true;
  return info;
}

/** Ends a terminal and everything it started; the next tab shows, or the panel closes. */
export async function closeTerminal(id: number): Promise<void> {
  const list = terminals.value;
  const at = list.findIndex((t) => t.id === id);
  if (at < 0) return;
  const rest = list.filter((t) => t.id !== id);
  terminals.value = rest;
  if (activeTerm.value === id) activeTerm.value = rest[Math.min(at, rest.length - 1)]?.id ?? null;
  if (!rest.length) terminalOpen.value = false;
  try { await theBackend()?.close(id); } catch { /* already gone */ }
}

/** A terminal whose shell ended starts again in its folder, in the same place. */
export async function restartTerminal(id: number): Promise<void> {
  const old = terminals.value.find((t) => t.id === id);
  const b = theBackend();
  if (!old || !b) return;
  let info: TermInfo;
  try { info = await b.open(old.cwd, old.label, 80, 24); } catch (e) { showNote(errText(e), 4000); return; }
  terminals.value = terminals.value.map((t) => (t.id === id ? info : t));
  if (activeTerm.value === id) activeTerm.value = info.id;
  try { await b.close(id); } catch { /* already gone */ }
}

/** Ctrl+J: shows the panel (with a first terminal for the open chat), or hides it. */
export function toggleTerminal(): void {
  if (terminalOpen.value) { terminalOpen.value = false; return; }
  if (!terminals.value.length) { void newTerminal(); return; }
  if (activeTerm.value === null || !terminals.value.some((t) => t.id === activeTerm.value)) activeTerm.value = terminals.value[0].id;
  terminalOpen.value = true;
}

// ── A reload ──────────────────────────────────────────────────────────────

const VIEW_KEY = "localcode.terminal";

interface ViewState { open: boolean; active: number | null }

function readView(): ViewState | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null");
    return v && typeof v === "object" ? { open: v.open === true, active: typeof v.active === "number" ? v.active : null } : null;
  } catch { return null; }
}

/**
 * Picks up the terminals that still run after a reload of the page: the shells live in the app,
 * so they are all there, and the panel opens as it was (sessionStorage, which a reload keeps and
 * a new start of the app does not). Returns the cleanup.
 */
export function installTerminal(): () => void {
  const b = theBackend();
  if (!b) return () => {};
  let live = true;
  const stops: Array<() => void> = [];
  void b.ready.then(() => b.list()).then((list) => {
    if (!live) return;
    // Opened by now (a quick Ctrl+J) and listed both: keep one of each.
    const known = new Set(terminals.value.map((t) => t.id));
    terminals.value = [...list.filter((t) => !known.has(t.id)), ...terminals.value];
    const was = readView();
    if (was && terminals.value.length) {
      if (was.active !== null && terminals.value.some((t) => t.id === was.active)) activeTerm.value = was.active;
      else activeTerm.value ??= terminals.value[0].id;
      if (was.open) terminalOpen.value = true;
    }
  }).catch((e) => console.warn("terminal list failed:", e)).finally(() => {
    if (!live) return;
    const save = () => {
      try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ open: terminalOpen.value, active: activeTerm.value })); } catch { /* a reload starts closed */ }
    };
    stops.push(terminalOpen.subscribe(save), activeTerm.subscribe(save));
  });
  return () => { live = false; for (const s of stops) s(); };
}

// ── Backends ──────────────────────────────────────────────────────────────

function defaultBackend(): TermBackend | null {
  if (typeof window === "undefined") return null;
  if ("__TAURI_INTERNALS__" in window) return tauriBackend();
  const bridge = import.meta.env.VITE_BRIDGE_URL ?? "http://127.0.0.1:7345";
  return import.meta.env.DEV && typeof EventSource !== "undefined" ? bridgeBackend(bridge) : null;
}

function tauriBackend(): TermBackend {
  const data: Array<(id: number, seq: number, data: string) => void> = [];
  const exits: Array<(id: number, code: number | null) => void> = [];
  const ready = (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await Promise.all([
      listen<{ id: number; seq: number; data: string }>("term://data", (e) => { for (const cb of data) cb(e.payload.id, e.payload.seq, e.payload.data); }),
      listen<{ id: number; code: number | null }>("term://exit", (e) => { for (const cb of exits) cb(e.payload.id, e.payload.code ?? null); }),
    ]);
  })();
  const call = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  };
  return {
    ready,
    open: (cwd, label, cols, rows) => call("term_open", { cwd, label, cols, rows }),
    write: (id, data) => call("term_write", { id, data }),
    resize: (id, cols, rows) => call("term_resize", { id, cols, rows }),
    close: (id) => call("term_close", { id }),
    list: () => call("term_list"),
    attach: (id) => call("term_attach", { id }),
    onData: (cb) => { data.push(cb); },
    onExit: (cb) => { exits.push(cb); },
  };
}

/** Development in a browser: the dev bridge runs the shell on pipes (scripts/dev-bridge.mjs). */
function bridgeBackend(base: string): TermBackend {
  const data: Array<(id: number, seq: number, data: string) => void> = [];
  const exits: Array<(id: number, code: number | null) => void> = [];
  const events = new EventSource(`${base}/term/events`);
  const ready = new Promise<void>((resolve, reject) => {
    events.addEventListener("open", () => resolve(), { once: true });
    events.addEventListener("error", () => reject(new Error(`Cannot reach the dev bridge at ${base}. Start it with npm run bridge.`)), { once: true });
  });
  ready.catch(() => {});
  const leave = () => events.close();
  addEventListener("pagehide", leave);
  events.addEventListener("data", (e) => {
    try {
      const m = JSON.parse((e as MessageEvent<string>).data);
      for (const cb of data) cb(m.id, m.seq, m.data);
    } catch { /* not one of ours */ }
  });
  events.addEventListener("exit", (e) => {
    try {
      const m = JSON.parse((e as MessageEvent<string>).data);
      for (const cb of exits) cb(m.id, m.code ?? null);
    } catch { /* not one of ours */ }
  });
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(`${base}/term/${path}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `${path} failed with HTTP ${res.status}`);
    return (text ? JSON.parse(text) : null) as T;
  };
  return {
    ready,
    open: (cwd, label, cols, rows) => post("open", { cwd, label, cols, rows }),
    write: (id, d) => post("write", { id, data: d }),
    resize: (id, cols, rows) => post("resize", { id, cols, rows }),
    close: (id) => post("close", { id }),
    list: () => post("list", {}),
    attach: (id) => post("attach", { id }),
    onData: (cb) => { data.push(cb); },
    onExit: (cb) => { exits.push(cb); },
  };
}
