import { signal } from "@preact/signals";
import type { AgentKind, ChatSummary, ExternalSession } from "../acp/types";
import { agentClient, chats, globalError, onAgentNotification, openChat, reloadOnOpen } from "./app";

// Sessions of Claude Code, Codex, Gemini CLI and opencode that ran in a terminal. The Agents area
// lists the ones not opened yet under their agent; opening one makes it a chat that the next message
// resumes. One still open in its terminal is followed: what comes in there shows in the chat (the
// agent sends it as updates) until you write in it, and `_localcode/agents/following` says when
// that starts and ends.

/** How often the list is read again while the Agents area is on screen. */
export const POLL_MS = 15_000;

export const externalSessions = signal<ExternalSession[]>([]);

const errText = (e: unknown) => String((e as { message?: unknown })?.message ?? e);

/** Reads the list again; an agent without the method (older) lists none. */
export async function refreshExternal(): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const list = await c.request<ExternalSession[]>("_localcode/agents/sessions");
    externalSessions.value = Array.isArray(list) ? list : [];
  } catch {
    externalSessions.value = [];
  }
}

/** `list` with chat `id` marked as following its terminal session or not; the same list when nothing changes. */
export function withFollowing(list: ChatSummary[], id: string, on: boolean): ChatSummary[] {
  const i = list.findIndex((c) => c.id === id);
  if (i < 0 || !!list[i].following === on) return list;
  const { following: _, ...rest } = list[i];
  const next = list.slice();
  next[i] = on ? { ...rest, following: true } : rest;
  return next;
}

onAgentNotification((method, params) => {
  if (method !== "_localcode/agents/following") return;
  const p = params as { sessionId?: unknown; following?: unknown } | null;
  if (typeof p?.sessionId === "string") chats.value = withFollowing(chats.value, p.sessionId, p.following === true);
});

/** The sessions of `agent` that are not a chat yet, newest first; with `query`, those whose title or folder has it. */
export const unopened = (list: ExternalSession[], agent: AgentKind, query = "") => {
  const q = query.trim().toLowerCase();
  return list
    .filter((s) => s.agent === agent && !s.chatId && (!q || s.title.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
};

/** Opens a terminal session as a chat (or the chat it already is, with its newer transcript). */
export async function openExternal(s: Pick<ExternalSession, "agent" | "sessionId">): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const summary = await c.request<ChatSummary>("_localcode/agents/open", { agent: s.agent, sessionId: s.sessionId });
    chats.value = [summary, ...chats.value.filter((x) => x.id !== summary.id)];
    externalSessions.value = externalSessions.value.map((x) => (x.agent === s.agent && x.sessionId === s.sessionId ? { ...x, chatId: summary.id } : x));
    reloadOnOpen(summary.id);
    await openChat(summary.id);
  } catch (e) {
    globalError.value = errText(e);
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let watchers = 0;

/**
 * Keeps the list fresh while anything watches it: at once, then every POLL_MS while the window is
 * visible. Returns the function that stops this watcher; the last one stops the polling.
 */
export function watchExternal(): () => void {
  watchers++;
  if (!timer) {
    void refreshExternal();
    timer = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) void refreshExternal();
    }, POLL_MS);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--watchers === 0 && timer) { clearInterval(timer); timer = null; }
  };
}
