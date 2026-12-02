import type { AgentKind, ChatSummary, PermissionOption } from "../acp/types";
import { agentKinds, booted, chatState, page } from "./app";
import type { ChatState, Item } from "./chat";
import { AGENT_NAMES, chatKind, projectOf } from "./group";

/**
 * The overview: every chat that works, waits for you or just finished, as a tile with what it is
 * doing. Threads of a coordinator are grouped under it. Everything here is read from the chat
 * list and the chats' own state; nothing reaches the agent except an answer to a question.
 */

/** Where a chat stands, for its knot. `queued`: a thread waiting for a free place to start. */
export type TileState = "waiting" | "running" | "queued" | "done" | "failed" | "idle";

/** A chat that finished within this time still shows, as done. */
export const RECENT_MS = 4 * 60 * 60 * 1000;
/** At most this many done chats show (the newest). */
export const MAX_DONE = 8;
/** The last step is cut to this many characters. */
export const STEP_MAX = 140;

/** The overview opens over the chat, and closes back to it. */
export function toggleOverview(): void {
  page.value = page.value === "overview" ? "chat" : "overview";
}

const OVERVIEW_KEY = "localcode.overview";

/**
 * An overview open when the page reloads (not when the app starts again) is open again: kept in
 * sessionStorage, written once the first connection is done and the open chat came back.
 */
export function installOverview(): () => void {
  let stopSave: (() => void) | null = null;
  const stopBoot = booted.subscribe((on) => {
    if (!on || stopSave) return;
    // A microtask later: the chat that was open has come back by then and set the page to it.
    queueMicrotask(() => {
      if (stopSave) return;
      let was = false;
      try { was = sessionStorage.getItem(OVERVIEW_KEY) === "1"; } catch { /* closed */ }
      if (was && page.peek() === "chat") page.value = "overview";
      stopSave = page.subscribe((p) => {
        try {
          if (p === "overview") sessionStorage.setItem(OVERVIEW_KEY, "1");
          else if (p !== "settings") sessionStorage.removeItem(OVERVIEW_KEY);
        } catch { /* a reload shows the chat */ }
      });
    });
  });
  return () => { stopBoot(); stopSave?.(); };
}

/**
 * The coordinator a thread chat belongs to: `thread.coordinator` (or `coordinator`) on its
 * summary, set by the agent for the threads a coordinator started. Null for any other chat.
 */
export function coordinatorOf(c: ChatSummary): string | null {
  const x = c as Omit<ChatSummary, "thread"> & { thread?: { coordinator?: unknown } | null; coordinator?: unknown };
  const v = x.thread?.coordinator ?? x.coordinator;
  return typeof v === "string" && v && v !== c.id ? v : null;
}

/** Text from another program on one short line: no control characters, no markdown marks at the start. */
export function oneLine(text: string, max = STEP_MAX): string {
  // eslint-disable-next-line no-control-regex
  const t = text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:[#>*\-+]+\s+|`{3}\w*\s*)+/, "");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** The newest thing in a chat, in a line: a step, the first line of an answer, a note, your message. */
export function lastStep(items: readonly Item[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    switch (it.type) {
      case "tool": return oneLine(it.title) || null;
      case "assistant": {
        const line = it.text.split("\n").find((l) => l.trim() && !/^\s*`{3}/.test(l));
        // An answer's inline code and bold marks go; the words stay.
        if (line) return oneLine(line.replace(/`+|\*\*/g, ""));
        if (it.thought.trim()) return "Thinking";
        continue;
      }
      case "notice": return oneLine(it.text) || null;
      case "user":
      case "steer": return it.text.trim() ? `You: ${oneLine(it.text)}` : null;
      default: continue;
    }
  }
  return null;
}

/** The chat's newest to-do list: how many are done of how many. */
export function todoProgress(items: readonly Item[]): { done: number; total: number } | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type !== "plan") continue;
    if (!it.entries.length) return null;
    return { done: it.entries.filter((e) => e.status === "completed").length, total: it.entries.length };
  }
  return null;
}

/** Whether the chat's newest step ended in an error. */
const failedLast = (items: readonly Item[]) => {
  const last = items[items.length - 1];
  return last?.type === "notice" && last.tone === "error";
};

/**
 * Where chat `c` stands now; idle when it neither works, waits nor finished lately. This window's
 * own state of the chat comes first; the chat list says so for a chat this window has not loaded
 * (a thread the coordinator started, a turn another agent delivered).
 */
export function tileState(c: ChatSummary, s: Pick<ChatState, "running" | "permission" | "items"> | undefined, now: number): TileState {
  if (s?.permission || (!s?.running && c.waiting)) return "waiting";
  if (s?.running || c.running) return "running";
  const t = c.thread?.status;
  if (t === "queued" || t === "starting") return "queued";
  if (now - c.updatedAt > RECENT_MS) return "idle";
  return s && failedLast(s.items) ? "failed" : "done";
}

/**
 * The question chat `s` waits on, for a quick answer from the overview: the step's title, and only
 * the once-only Allow and Deny it offered. A dangerous step has no quick answer (it is read in its
 * chat), nor has a question without those two options.
 */
export function quickAsk(s: Pick<ChatState, "permission" | "items">): { title: string; allow: PermissionOption | null; deny: PermissionOption | null } | null {
  const p = s.permission;
  if (!p) return null;
  const step = s.items.find((i): i is Extract<Item, { type: "tool" }> => i.type === "tool" && i.id === p.toolCallId);
  const quick = !step?.dangerous;
  return {
    title: oneLine(step?.title ?? "Run a tool"),
    allow: quick ? p.options.find((o) => o.kind === "allow_once") ?? null : null,
    deny: quick ? p.options.find((o) => o.kind === "reject_once") ?? null : null,
  };
}

/** Who works in a chat: another agent by its name, else LocalCode's model. */
export function whoOf(c: ChatSummary, model: string | null): string {
  if (c.agent) return agentKinds.peek().find((k) => k.kind === c.agent)?.title ?? AGENT_NAMES[c.agent as AgentKind] ?? c.agent;
  return model || "LocalCode";
}

/** A folder's last part. */
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Where a chat works: its project's folder, or none for a quick chat. */
export const whereOf = (c: ChatSummary): string | null => (chatKind(c) === "chat" ? null : folderName(projectOf(c)) || null);

/** A short age: now, 5m, 3h, 2d. */
export function age(t: number, now: number): string {
  const d = Math.max(0, now - t);
  if (d < 60_000) return "now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h`;
  return `${Math.floor(d / 86_400_000)}d`;
}

export interface OverviewItem { chat: ChatSummary; state: TileState }
export interface OverviewGroup { key: string; kind: "threads" | "waiting" | "running" | "done"; name: string; items: OverviewItem[] }

const ORDER: Record<TileState, number> = { waiting: 0, running: 1, queued: 1, failed: 2, done: 2, idle: 3 };
const newestFirst = (a: OverviewItem, b: OverviewItem) => b.chat.updatedAt - a.chat.updatedAt;

/**
 * The overview's groups: each coordinator with its threads first (while any of them works, waits
 * or finished lately), then the chats waiting for you, those working, and the newest done ones.
 */
export function overviewGroups(list: readonly ChatSummary[], stateOf: (c: ChatSummary) => TileState): OverviewGroup[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const items = list.map((chat) => ({ chat, state: stateOf(chat) }));
  // Threads by their coordinator, when the coordinator is a chat the list knows.
  const threads = new Map<string, OverviewItem[]>();
  for (const it of items) {
    const co = coordinatorOf(it.chat);
    if (!co || !byId.has(co)) continue;
    threads.set(co, [...(threads.get(co) ?? []), it]);
  }
  const grouped = new Set<string>();
  const out: OverviewGroup[] = [];
  const groups = [...threads].map(([co, members]) => {
    const head = items.find((x) => x.chat.id === co)!;
    const all = [head, ...members.sort((a, b) => ORDER[a.state] - ORDER[b.state] || newestFirst(a, b))];
    return { co, all, rank: Math.min(...all.map((x) => ORDER[x.state])), newest: Math.max(...all.map((x) => x.chat.updatedAt)) };
  }).filter((g) => g.rank < ORDER.idle).sort((a, b) => a.rank - b.rank || b.newest - a.newest);
  for (const g of groups) {
    for (const x of g.all) grouped.add(x.chat.id);
    out.push({ key: `threads:${g.co}`, kind: "threads", name: byId.get(g.co)!.title, items: g.all });
  }
  const rest = items.filter((x) => !grouped.has(x.chat.id) && !threads.has(x.chat.id) && x.state !== "idle");
  const waiting = rest.filter((x) => x.state === "waiting").sort(newestFirst);
  const running = rest.filter((x) => x.state === "running" || x.state === "queued").sort((a, b) => ORDER[a.state] - ORDER[b.state] || newestFirst(a, b));
  const done = rest.filter((x) => x.state === "done" || x.state === "failed").sort(newestFirst).slice(0, MAX_DONE);
  if (waiting.length) out.push({ key: "waiting", kind: "waiting", name: "Waiting for you", items: waiting });
  if (running.length) out.push({ key: "running", kind: "running", name: "Working", items: running });
  if (done.length) out.push({ key: "done", kind: "done", name: "Recently done", items: done });
  return out;
}

/** Where chat `c` stands now, from its state in this window. */
export const stateNow = (c: ChatSummary, now: number): TileState => tileState(c, chatState(c.id).value, now);
