import { signal } from "@preact/signals";
import type { BoardView, ChatSummary, PlanItem, ThreadAgent, ThreadCounts, ThreadLink, ThreadRecord, ThreadStatus } from "../acp/types";
import { adoptChat, agentClient, booted, chats, chatState, onAgentNotification, refreshChats } from "./app";
import { addNotice } from "./chat";

// Threads (`/threads`): a coordinator chat splits a goal into threads, parallel chats that each work
// on one part on a branch of their own. The coordinator proposes a plan; you confirm it here (and may
// change it first); then each thread runs as a chat of its own, as many at once as the setting
// "threads at once" allows. The agent sends each coordinator's board whenever it changes
// (`_localcode/threads/changed`); this module keeps it, puts new thread chats into the list before
// their first step shows, and asks the agent to start, stop or message them.

/** Each coordinator's board, by its chat id. */
export const boards = signal<ReadonlyMap<string, BoardView>>(new Map());
/** Coordinators with a request on its way: their buttons wait for it. */
export const boardBusy = signal<ReadonlySet<string>>(new Set());

const STATUSES: readonly string[] = ["queued", "starting", "running", "waiting", "done", "failed", "cancelled", "stopped"];
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** A board as the agent sent it, or null when it is not one. */
export function asBoard(v: unknown): BoardView | null {
  const b = v as BoardView | null;
  if (!b || typeof b !== "object" || typeof b.coordinator !== "string" || !Array.isArray(b.threads)) return null;
  if (!b.threads.every((t) => t && Number.isInteger(t.index) && typeof t.title === "string" && STATUSES.includes(t.status))) return null;
  return { ...b, plan: Array.isArray(b.plan) ? b.plan : null, agents: Array.isArray(b.agents) ? b.agents : ["localcode"] };
}

/** How a thread's chat names its place, as the chat list has it. */
export const linkOf = (b: BoardView, t: ThreadRecord): ThreadLink => ({ coordinator: b.coordinator, index: t.index, status: t.status, title: t.title });

/** The counts a coordinator's list entry carries. */
export function countsOf(b: BoardView): ThreadCounts {
  const n = (s: ThreadStatus[]) => b.threads.filter((t) => s.includes(t.status)).length;
  return {
    total: b.threads.length, running: n(["starting", "running"]), waiting: n(["waiting"]), queued: n(["queued"]),
    done: n(["done"]), failed: n(["failed", "cancelled", "stopped"]), state: b.state,
  };
}

/** A list entry for a thread's chat the list does not have yet; the next list from the agent fills in its branch. */
export function threadSummary(b: BoardView, t: ThreadRecord, now = Date.now()): ChatSummary {
  return {
    id: t.chatId!, title: t.title, cwd: b.cwd, mode: "build", kind: "code", updatedAt: now,
    ...(t.agent !== "localcode" ? { agent: t.agent } : {}), thread: linkOf(b, t),
  };
}

const sameLink = (a: ThreadLink | undefined, b: ThreadLink) => !!a && a.coordinator === b.coordinator && a.index === b.index && a.status === b.status && a.title === b.title;
const sameCounts = (a: ThreadCounts | undefined, b: ThreadCounts) => !!a && (Object.keys(b) as Array<keyof ThreadCounts>).every((k) => a[k] === b[k]);

/** Takes in a board: new thread chats join the list (and count as loaded), the list's links follow. */
export function applyBoard(raw: unknown): void {
  const b = asBoard(raw);
  if (!b) return;
  boards.value = new Map(boards.value).set(b.coordinator, b);
  let adopted = false;
  const known = new Set(chats.value.map((c) => c.id));
  for (const t of b.threads) {
    // Only a chat the agent just made: before the first list (a reloaded page), an unknown one is not new,
    // and it must load (with its transcript and open question) when it is opened.
    if (!t.chatId || known.has(t.chatId) || !booted.value) continue;
    adoptChat(threadSummary(b, t));
    adopted = true;
  }
  const links = new Map(b.threads.filter((t) => t.chatId).map((t) => [t.chatId!, linkOf(b, t)]));
  const counts = countsOf(b);
  let changed = false;
  const next = chats.value.map((c) => {
    const l = links.get(c.id);
    if (l && !sameLink(c.thread, l)) { changed = true; return { ...c, thread: l }; }
    if (c.id === b.coordinator && !sameCounts(c.threads, counts)) { changed = true; return { ...c, threads: counts }; }
    return c;
  });
  if (changed) chats.value = next;
  // Its branch and folder come with the agent's list.
  if (adopted) void refreshChats();
}

onAgentNotification((method, params) => {
  if (method === "_localcode/threads/changed") applyBoard((params as { board?: unknown } | null)?.board);
});

/** The board of chat `id` from the agent (a coordinator opened after a restart); none when it coordinates nothing. */
export async function loadBoard(id: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const b = await c.request<unknown>("_localcode/threads/get", { sessionId: id });
    if (b) applyBoard(b);
  } catch { /* an older agent: no threads */ }
}

/** Runs one request about coordinator `id`'s threads; a refusal shows in its chat. */
async function ask(id: string, method: string, params: Record<string, unknown>): Promise<boolean> {
  const c = agentClient();
  if (!c) return false;
  boardBusy.value = new Set(boardBusy.value).add(id);
  try {
    const r = await c.request<unknown>(method, { sessionId: id, ...params });
    const b = asBoard(r) ?? asBoard((r as { board?: unknown } | null)?.board);
    if (b) applyBoard(b);
    return true;
  } catch (e) {
    const s = chatState(id);
    s.value = addNotice(s.value, errText(e), "error");
    return false;
  } finally {
    const left = new Set(boardBusy.value);
    left.delete(id);
    boardBusy.value = left;
  }
}

/** Starts the proposed plan, as you changed it. */
export const startThreads = (id: string, plan: PlanItem[]) => ask(id, "_localcode/threads/start", { threads: plan });
export const dropPlan = (id: string) => ask(id, "_localcode/threads/drop", {});
export const resumeThreads = (id: string) => ask(id, "_localcode/threads/resume", {});
/** Stops thread `index`, or every thread. */
export const stopThreads = (id: string, index?: number) => ask(id, "_localcode/threads/cancel", index === undefined ? {} : { thread: index });
export const sendToThread = (id: string, index: number, text: string) => ask(id, "_localcode/threads/send", { thread: index, text });

/** A plan row as you edit it: trimmed, with no empty tasks. */
export function cleanPlan(rows: PlanItem[]): PlanItem[] {
  return rows
    .map((r) => ({ title: r.title.replace(/\s+/g, " ").trim(), task: r.task.trim(), agent: r.agent }))
    .filter((r) => r.task)
    .map((r) => ({ ...r, title: r.title || r.task.split("\n")[0].slice(0, 80) }));
}

/** Whether `a` may take a thread: LocalCode always, another agent only where the agent offers it. */
export const canTake = (b: BoardView, a: ThreadAgent) => b.agents.includes(a);

/**
 * A group's chats with each coordinator's threads right under it, in their order; a thread whose
 * coordinator is not in the list stays where it is.
 */
export function nestThreads(list: ChatSummary[]): Array<{ chat: ChatSummary; nested: boolean }> {
  const here = new Set(list.map((c) => c.id));
  const under = new Map<string, ChatSummary[]>();
  for (const c of list) {
    const co = c.thread?.coordinator;
    if (co && co !== c.id && here.has(co)) under.set(co, [...(under.get(co) ?? []), c]);
  }
  const out: Array<{ chat: ChatSummary; nested: boolean }> = [];
  for (const c of list) {
    const co = c.thread?.coordinator;
    if (co && co !== c.id && here.has(co)) continue;
    out.push({ chat: c, nested: false });
    for (const t of (under.get(c.id) ?? []).sort((a, b) => (a.thread!.index - b.thread!.index))) out.push({ chat: t, nested: true });
  }
  return out;
}
