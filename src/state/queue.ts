import { effect, signal } from "@preact/signals";
import type { QueuedMessage, QueueView } from "../acp/types";
import { agentClient, agentStatus, onAgentNotification } from "./app";

/**
 * Messages while the agent works, in a LocalCode chat. Enter while a turn runs queues the message:
 * the agent keeps it and starts it when the turn ends (session/prompt, answered then). Steer sends
 * it into the running turn instead (`_localcode/steer`): the model gets it before its next step. A
 * stop pauses the queue rather than emptying it; Resume sends it on. The agent says what waits
 * whenever that changes (`_localcode/queue`), and this module only shows and asks.
 */

/** Each chat's waiting messages, as the agent last said. */
export const chatQueues = signal<ReadonlyMap<string, QueueView>>(new Map());

const EMPTY: QueueView = { paused: false, items: [] };
/** More is no queue anyone reads; any agent can send one, so its size is capped here. */
export const MAX_QUEUED = 50;
const MAX_TEXT = 4000;

export function queueOf(chatId: string, all = chatQueues.value): QueueView {
  return all.get(chatId) ?? EMPTY;
}

/** A queue as another program sent it, made safe to draw: text only, known kinds, capped. */
export function cleanQueue(raw: unknown): QueueView | null {
  const p = raw as { paused?: unknown; items?: unknown } | null;
  if (!p || typeof p !== "object" || !Array.isArray(p.items)) return null;
  const items: QueuedMessage[] = [];
  for (const it of p.items.slice(0, MAX_QUEUED)) {
    const m = it as Record<string, unknown> | null;
    if (!m || typeof m.id !== "string" || typeof m.text !== "string" || (m.kind !== "prompt" && m.kind !== "steer")) continue;
    items.push({
      id: m.id, text: m.text.slice(0, MAX_TEXT), kind: m.kind,
      ...(typeof m.from === "string" ? { from: m.from } : {}), ...(m.late === true ? { late: true } : {}),
    });
  }
  return { paused: p.paused === true && items.length > 0, items };
}

function setQueue(chatId: string, q: QueueView): void {
  const next = new Map(chatQueues.value);
  if (q.items.length) next.set(chatId, q);
  else next.delete(chatId);
  chatQueues.value = next;
}

/** The notification (or a request's answer) replaces the chat's queue; anything malformed is ignored. */
export function applyQueue(params: unknown): void {
  const id = (params as { sessionId?: unknown } | null)?.sessionId;
  const q = cleanQueue(params);
  if (typeof id === "string" && q) setQueue(id, q);
}

onAgentNotification((method, params) => {
  if (method === "_localcode/queue") applyQueue(params);
});

// A stopped agent took what waited along with it.
effect(() => {
  if (agentStatus.value.running) return;
  if (chatQueues.peek().size) chatQueues.value = new Map();
});

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/**
 * Sends `text` into the running turn of chat `chatId`. "steered": the model gets it before its next
 * step; "idle": nothing runs (any more), so send it as a message; otherwise the reason it failed.
 */
export async function steer(chatId: string, text: string): Promise<"steered" | "idle" | { error: string }> {
  const c = agentClient();
  if (!c) return { error: "The agent is not running." };
  try {
    const r = await c.request<{ accepted?: boolean }>("_localcode/steer", { sessionId: chatId, text });
    return r?.accepted ? "steered" : "idle";
  } catch (e) {
    return { error: errText(e) };
  }
}

/** Runs a queue request; its answer is the queue as it is now. Null when it worked, else why not. */
async function ask(method: string, params: Record<string, unknown>): Promise<string | null> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    applyQueue({ sessionId: params.sessionId, ...(await c.request<object>(method, params)) });
    return null;
  } catch (e) {
    return errText(e);
  }
}

/** Takes a waiting message out; its message never goes. */
export const removeQueued = (chatId: string, id: string) => ask("_localcode/queue/remove", { sessionId: chatId, id });
/** Changes the text of one of your waiting messages. */
export const editQueued = (chatId: string, id: string, text: string) => ask("_localcode/queue/edit", { sessionId: chatId, id, text });
/** A paused queue goes on: its first message starts when nothing runs. */
export const resumeQueue = (chatId: string) => ask("_localcode/queue/resume", { sessionId: chatId });
