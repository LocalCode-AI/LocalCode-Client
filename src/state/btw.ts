import { effect, signal } from "@preact/signals";
import { activeId, agentClient, agentStatus, chatState, onAgentNotification, queueSend, send } from "./app";
import { fillComposer, focusComposer } from "./ui";

/**
 * Side questions (`/btw` in the agent): a quick question about a chat, answered without tools. The
 * model sees the chat, but neither the question nor its answer joins it, so the chat's context stays
 * as it was. Each chat keeps its side questions of this session for its card (BtwCard.tsx), which
 * pages through them; the agent lets a follow-up see the earlier ones. The answer streams as
 * `_localcode/btw/update` and comes back with the request.
 */

export type BtwStatus = "asking" | "done" | "error" | "stopped";

export interface BtwEntry {
  /** Ours, sent with the request, so the streamed updates find their entry. */
  id: string;
  question: string;
  answer: string;
  status: BtwStatus;
  error?: string;
}

export interface BtwCard {
  entries: BtwEntry[];
  /** The entry on show. */
  index: number;
  open: boolean;
  /** Bumped to put the focus in the card's field. */
  focus: number;
}

/** Each chat's card, as long as the app runs. */
export const btwCards = signal<ReadonlyMap<string, BtwCard>>(new Map());

/** Entries a card keeps; the oldest go first. */
export const MAX_ENTRIES = 20;
/** The agent keeps a question to 4000 characters; an answer is cut here, whatever an agent sends. */
const MAX_QUESTION = 4000;
const MAX_ANSWER = 40_000;

let seq = 0;

const EMPTY: BtwCard = { entries: [], index: 0, open: false, focus: 0 };

export function btwOf(chatId: string, all = btwCards.value): BtwCard {
  return all.get(chatId) ?? EMPTY;
}

function put(chatId: string, card: BtwCard): void {
  const next = new Map(btwCards.value);
  next.set(chatId, card);
  btwCards.value = next;
}

function patch(chatId: string, entryId: string, change: Partial<BtwEntry>): void {
  const card = btwCards.value.get(chatId);
  if (!card) return;
  const i = card.entries.findIndex((e) => e.id === entryId);
  if (i < 0) return;
  const entries = [...card.entries];
  entries[i] = { ...entries[i], ...change };
  put(chatId, { ...card, entries });
}

/** "/btw <question>": the question ('' when none was given); null when `text` is no /btw. */
export function btwCommand(text: string): string | null {
  const m = /^\/btw(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? (m[1] ?? "").trim() : null;
}

/** One question as the card shows and sends it: control characters out, capped. */
export function cleanQuestion(q: string): string {
  return q.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, MAX_QUESTION);
}

/** Opens the card on the newest side question, with the focus in its field. */
export function openBtw(chatId: string): void {
  const card = btwOf(chatId);
  put(chatId, { ...card, open: true, index: Math.max(0, card.entries.length - 1), focus: card.focus + 1 });
}

/** Closes the card; an answer still coming stops. The side questions stay for the next time. */
export function closeBtw(chatId: string): void {
  const card = btwCards.value.get(chatId);
  if (!card?.open) return;
  put(chatId, { ...card, open: false });
  if (card.entries.some((e) => e.status === "asking")) void agentClient()?.request("_localcode/btw/cancel", { sessionId: chatId }).catch(() => undefined);
}

/** Closes the open chat's card: Escape does that before it stops a task (keys.ts). */
export function closeOpenBtw(): boolean {
  const id = activeId.value;
  if (!id || !btwOf(id).open) return false;
  closeBtw(id);
  return true;
}

export function pageBtw(chatId: string, dir: -1 | 1): void {
  const card = btwCards.value.get(chatId);
  if (!card) return;
  const index = Math.max(0, Math.min(card.entries.length - 1, card.index + dir));
  if (index !== card.index) put(chatId, { ...card, index });
}

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** Asks a side question in chat `chatId`; the card opens on it. One at a time: a new one stops the one still coming. */
export async function askBtw(chatId: string, raw: string): Promise<void> {
  const question = cleanQuestion(raw);
  if (!question) return openBtw(chatId);
  const card = btwOf(chatId);
  const c = agentClient();
  const id = `b${++seq}`;
  const entry: BtwEntry = c
    ? { id, question, answer: "", status: "asking" }
    : { id, question, answer: "", status: "error", error: agentStatus.value.error ?? "The agent is not running." };
  const entries = [...card.entries, entry].slice(-MAX_ENTRIES);
  put(chatId, { entries, index: entries.length - 1, open: true, focus: card.focus });
  if (!c) return;
  // The agent stops the one still coming itself; that request comes back as cancelled.
  try {
    const r = await c.request<{ answer?: unknown; cancelled?: unknown }>("_localcode/btw", { sessionId: chatId, question, id });
    if (r?.cancelled === true) patch(chatId, id, { status: "stopped" });
    else patch(chatId, id, { status: "done", answer: typeof r?.answer === "string" ? r.answer.slice(0, MAX_ANSWER) : "" });
  } catch (e) {
    patch(chatId, id, { status: "error", error: errText(e) });
  }
}

/** Stops the answer still coming in chat `chatId`. */
export function stopBtw(chatId: string): void {
  void agentClient()?.request("_localcode/btw/cancel", { sessionId: chatId }).catch(() => undefined);
}

/**
 * "Ask in the chat": the side question on show goes to the chat as a real message (queued while a
 * turn runs). A chat beside the open one gets it in its composer instead, ready to send.
 */
export async function askInChat(chatId: string): Promise<void> {
  const card = btwOf(chatId);
  const entry = card.entries[card.index];
  if (!entry) return;
  put(chatId, { ...card, open: false });
  if (chatState(chatId).value.running) { void queueSend(chatId, entry.question); return; }
  if (chatId === activeId.value && (await send(entry.question))) return;
  fillComposer(chatId, entry.question, []);
  focusComposer.value++;
}

/** A streamed piece of an answer: the whole answer so far, for the entry still asking. */
export function applyBtwUpdate(params: unknown): void {
  const p = params as { sessionId?: unknown; id?: unknown; text?: unknown } | null;
  if (!p || typeof p.sessionId !== "string" || typeof p.id !== "string" || typeof p.text !== "string") return;
  const card = btwCards.value.get(p.sessionId);
  const entry = card?.entries.find((e) => e.id === p.id);
  if (!entry || entry.status !== "asking") return;
  patch(p.sessionId, p.id, { answer: p.text.slice(0, MAX_ANSWER) });
}

onAgentNotification((method, params) => {
  if (method === "_localcode/btw/update") applyBtwUpdate(params);
});

// A stopped agent took the answers still coming with it.
effect(() => {
  if (agentStatus.value.running) return;
  const all = btwCards.peek();
  if (![...all.values()].some((c) => c.entries.some((e) => e.status === "asking"))) return;
  const next = new Map<string, BtwCard>();
  for (const [id, c] of all) {
    next.set(id, { ...c, entries: c.entries.map((e) => (e.status === "asking" ? { ...e, status: "error" as const, error: "The agent stopped." } : e)) });
  }
  btwCards.value = next;
});
