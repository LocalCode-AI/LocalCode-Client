import { effect } from "@preact/signals";
import { emitTo, listen } from "@tauri-apps/api/event";
import type { ContentBlock } from "../acp/types";
import {
  QUICK_EVENTS as EV, readAsk, type QuickInit, type QuickPlace, type QuickSnapshot, type QuickStatus, type QuickTurn,
} from "../quick/protocol";
import { agentStatus, booted, cancelIn, chats, chatState, ensureLoaded, globalError, newChat, openChat, sendIn } from "./app";
import type { ChatState } from "./chat";
import { chatKind } from "./group";
import { loadQuickPrefs } from "./quickPrefs";
import { loadTray } from "./tray";

// The main window's half of quick entry (src-tauri/src/quick.rs, src/quick/): the quick window asks
// here, and its chat runs in this window like any other (it shows in the sidebar, its permission
// questions come up here). What the quick window shows is sent to it as it changes.

/** How the two windows reach each other: Tauri events in the app, a fake in tests. */
export interface QuickBus {
  on(event: string, cb: (payload: unknown) => void): void;
  /** To the quick window. */
  emit(event: string, payload: unknown): void;
}

const QUICK_WINDOW = "quick";
/** The quick window's chat, so a reload of this page goes on sending it its answer. */
const KEY = "localcode.quickChat";
const PLACES_MAX = 5;
const TURNS_MAX = 6;
/** The answer the quick window shows at most; the whole of it is a click away in LocalCode. */
const ANSWER_MAX = 60_000;
/** Snapshots go out at most this often while an answer streams (a frame or so, not every token). */
const SEND_EVERY = 50;
/** Timers of a hidden page (this window in the tray) may wait a second or more: a held snapshot
 * goes out with the next change at the latest, and a change of status at once. */
const now = () => Date.now();
const NOT_RUNNING = "The agent is not running. Open LocalCode to start it.";

let bus: QuickBus | null = null;
let current: string | null = null;
let currentPlace = "";
let asking = false;
let unwatch: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let waiting: QuickSnapshot | null | undefined;
let lastSent = "";
let lastAt = 0;
let lastStatus: string | null = null;

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** Recent project folders of LocalCode's own chats, newest first; a quick chat is always the first place. */
export function quickPlaces(): QuickPlace[] {
  const seen = new Set<string>();
  const out: QuickPlace[] = [{ key: "chat", label: "Quick chat", hint: "No folder, no tools", target: { kind: "chat" } }];
  const recent = chats.value.filter((c) => chatKind(c) === "code" && !c.agent && c.cwd).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const c of recent) {
    if (seen.has(c.cwd)) continue;
    seen.add(c.cwd);
    out.push({ key: `project:${c.cwd}`, label: baseName(c.cwd), hint: c.cwd, target: { kind: "project", cwd: c.cwd } });
    if (out.length > PLACES_MAX) break;
  }
  return out;
}

/** What the quick window shows of chat `id`. */
export function snapshotOf(id: string, st: ChatState, title: string, place: string): QuickSnapshot {
  const turns: QuickTurn[] = [];
  let step: string | null = null;
  let error: string | null = null;
  for (const it of st.items) {
    const last = turns[turns.length - 1];
    if (it.type === "user") {
      turns.push({ question: it.text, answer: "" });
      step = null;
      error = null;
    } else if (it.type === "assistant" && last && it.text) {
      last.answer = last.answer ? `${last.answer}\n\n${it.text}` : it.text;
      step = null;
    } else if (it.type === "tool" && !it.parent) {
      step = it.title;
    } else if (it.type === "notice" && it.tone === "error") {
      error = it.text;
    }
  }
  for (const t of turns) if (t.answer.length > ANSWER_MAX) t.answer = `${t.answer.slice(0, ANSWER_MAX)}…`;
  const status: QuickStatus = st.permission ? "waiting" : st.running ? (turns.length ? "running" : "starting") : error ? "error" : "done";
  return { chatId: id, title, place, turns: turns.slice(-TURNS_MAX), step: st.running ? step : null, status, error };
}

const titleOf = (id: string) => chats.value.find((c) => c.id === id)?.title ?? "";

/** A snapshot for what never became a chat (no agent, a refused folder). */
const failed = (question: string, place: string, error: string): QuickSnapshot => ({
  chatId: null, title: "", place, turns: [{ question, answer: "" }], step: null, status: "error", error,
});

function send(snap: QuickSnapshot | null): void {
  const text = JSON.stringify(snap);
  if (text === lastSent) return;
  lastSent = text;
  bus?.emit(EV.state, snap);
}

/**
 * The newest snapshot goes out now when the last one is SEND_EVERY ms old or the status changed
 * (an answer's end is never held back); otherwise it waits for the next change or a short timer.
 */
function schedule(snap: QuickSnapshot | null): void {
  const status = snap ? snap.status : null;
  if (now() - lastAt >= SEND_EVERY || status !== lastStatus) {
    if (timer) { clearTimeout(timer); timer = null; }
    waiting = undefined;
    lastAt = now();
    lastStatus = status;
    send(snap);
    return;
  }
  waiting = snap;
  timer ??= setTimeout(() => {
    timer = null;
    if (waiting !== undefined) { const s = waiting; waiting = undefined; lastAt = 0; schedule(s); }
  }, SEND_EVERY);
}

function remember(): void {
  try {
    if (current) sessionStorage.setItem(KEY, JSON.stringify({ id: current, place: currentPlace }));
    else sessionStorage.removeItem(KEY);
  } catch { /* a reload of this page loses the quick window's chat */ }
}

function follow(id: string, place: string): void {
  unwatch?.();
  current = id;
  currentPlace = place;
  remember();
  unwatch = effect(() => {
    const st = chatState(id).value;
    schedule(snapshotOf(id, st, titleOf(id), place));
  });
}

function forget(): void {
  unwatch?.();
  unwatch = null;
  current = null;
  currentPlace = "";
  remember();
  schedule(null);
}

function init(): QuickInit {
  const snapshot = current ? snapshotOf(current, chatState(current).value, titleOf(current), currentPlace) : null;
  const down = !booted.value ? "LocalCode is starting." : agentStatus.value.running ? null : NOT_RUNNING;
  return { places: quickPlaces(), snapshot, down };
}

async function ask(payload: unknown): Promise<void> {
  const a = readAsk(payload);
  if (!a || asking) return;
  const place = a.target.kind === "chat" ? "Quick chat" : baseName(a.target.cwd);
  // Only a folder LocalCode already works in: the quick window cannot name any other.
  if (a.target.kind === "project" && !quickPlaces().some((p) => p.target.kind === "project" && p.target.cwd === (a.target as { cwd: string }).cwd)) return;
  if (!agentStatus.value.running) { schedule(failed(a.text, place, agentStatus.value.error ?? NOT_RUNNING)); return; }
  let id = a.followUp ? current : null;
  // One turn at a time: the window waits for the answer before it asks again.
  if (id && chatState(id).value.running) return;
  if (!id) {
    asking = true;
    unwatch?.();
    unwatch = null;
    current = null;
    schedule({ chatId: null, title: "", place, turns: [{ question: a.text, answer: "" }], step: null, status: "starting", error: null });
    const before = globalError.value;
    try {
      id = await newChat(a.target.kind === "project" ? a.target.cwd : undefined, undefined, false);
    } finally {
      asking = false;
    }
    if (!id) {
      const why = globalError.value !== before && globalError.value ? globalError.value : "Could not start a chat.";
      schedule(failed(a.text, place, why));
      return;
    }
    follow(id, place);
  }
  const blocks: ContentBlock[] = a.images.map((i) => ({ type: "image", data: i.data, mimeType: i.mimeType }));
  await sendIn(id, a.text, blocks);
}

/** After a reload of this page: the quick window's chat, if it had one, goes on reaching it. */
async function restore(): Promise<void> {
  let saved: { id?: unknown; place?: unknown } | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { saved = null; }
  const id = typeof saved?.id === "string" ? saved.id : null;
  if (id && chats.value.some((c) => c.id === id)) {
    await ensureLoaded(id);
    follow(id, typeof saved?.place === "string" ? saved.place : "");
  } else if (id) {
    forget();
  }
  bus?.emit(EV.init, init());
}

const tauriBus = (): QuickBus => ({
  on(event, cb) { void listen(event, (e) => cb(e.payload)); },
  emit(event, payload) { void emitTo(QUICK_WINDOW, event, payload).catch(() => { /* no quick window yet */ }); },
});

/** Starts listening to the quick window. Call once, at startup; outside the desktop app it does nothing. */
export function initQuickHost(b: QuickBus | null = "__TAURI_INTERNALS__" in window ? tauriBus() : null): void {
  if (!b || bus) return;
  bus = b;
  // The palette names the shortcut.
  void loadQuickPrefs();
  void loadTray();
  b.on(EV.hello, () => b.emit(EV.init, init()));
  b.on(EV.ask, (p) => void ask(p));
  b.on(EV.stop, () => { if (current) cancelIn(current); });
  b.on(EV.reset, () => forget());
  b.on(EV.open, (p) => {
    if (typeof p !== "string" || !chats.value.some((c) => c.id === p)) return;
    void openChat(p);
    // It is LocalCode's chat now; the next quick entry starts empty.
    if (p === current) forget();
  });
  // Once connected (also after a reload of this page): the places, and the chat it had.
  let done = false;
  effect(() => {
    if (!booted.value || done) return;
    done = true;
    // Outside this effect, so what restore reads does not run it again.
    queueMicrotask(() => void restore());
  });
}

/** For tests: back to before initQuickHost. */
export function resetQuickHost(): void {
  unwatch?.();
  unwatch = null;
  if (timer) clearTimeout(timer);
  timer = null;
  waiting = undefined;
  bus = null;
  current = null;
  currentPlace = "";
  asking = false;
  lastSent = "";
  lastAt = 0;
  lastStatus = null;
}
