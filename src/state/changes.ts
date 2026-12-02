import { signal } from "@preact/signals";
import type { ChangedFile, ChangesSummary, ChatChanges } from "../acp/types";
import { activeId, agentClient, chatState, queueSend, send } from "./app";
import { addNotice } from "./chat";
import { fillComposer, focusComposer, showNote } from "./ui";

/**
 * The changes view: what the agent changed in a chat (`_localcode/changes/*`), the "+12 −3" in its
 * header, comments on lines that go to the agent as your own message, and reverting a file or one
 * change of it. Nothing here writes a file: a revert is the agent's, after your Yes, and it refuses
 * a file that changed since you saw it.
 *
 * What should outlive a reload of the page (the panel left open, comments not sent yet) is kept in
 * sessionStorage; a new start of the app begins without them.
 */

/** One comment on a line or a range of lines, waiting to be sent. */
export interface DraftComment {
  path: string;
  /** new: lines of the file as it is now; old: removed lines, numbered in the file before. */
  side: "new" | "old";
  line: number;
  end: number;
  /** The lines as shown, each with its sign ("+", "-" or " "). */
  snippet: string[];
  text: string;
}

export interface ChangesState {
  data: ChatChanges | null;
  loading: boolean;
  error: string | null;
}

/** The header counts by chat; a chat not asked about yet has none. */
export const changeCounts = signal<ReadonlyMap<string, ChangesSummary>>(new Map());
/** The full list by chat, for an open panel. */
export const changesOf = signal<ReadonlyMap<string, ChangesState>>(new Map());
/** Chats whose changes panel is open. */
export const changesOpen = signal<ReadonlySet<string>>(new Set());
/** Comments not sent yet, by chat. */
export const drafts = signal<ReadonlyMap<string, readonly DraftComment[]>>(new Map());
/** Chats with a revert on its way. */
export const reverting = signal<ReadonlySet<string>>(new Set());
/** unified, or old and new side by side (offered only when the panel is wide enough). */
export const changesLayout = signal<"unified" | "split">("unified");

const OPEN_KEY = "localcode.changes.open";
const DRAFTS_KEY = "localcode.changes.drafts";
const LAYOUT_KEY = "localcode.changes.layout";
/** Comments kept per chat at most, and characters per comment. */
const MAX_DRAFTS = 50;
const MAX_TEXT = 4000;

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

function store(key: string, value: unknown): void {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: it lasts this page only */ }
}

function read(key: string): unknown {
  try { return JSON.parse(sessionStorage.getItem(key) ?? "null"); } catch { return null; }
}

const isDraft = (d: any): d is DraftComment =>
  !!d && typeof d.path === "string" && (d.side === "new" || d.side === "old") && Number.isInteger(d.line) && Number.isInteger(d.end)
  && Array.isArray(d.snippet) && d.snippet.every((l: unknown) => typeof l === "string") && typeof d.text === "string";

/** After a reload of the page: the panels left open and the comments not sent yet. */
export function restoreChanges(): void {
  const open = read(OPEN_KEY);
  if (Array.isArray(open)) changesOpen.value = new Set(open.filter((x): x is string => typeof x === "string"));
  const saved = read(DRAFTS_KEY);
  if (saved && typeof saved === "object") {
    const m = new Map<string, DraftComment[]>();
    for (const [id, list] of Object.entries(saved as Record<string, unknown>)) {
      if (Array.isArray(list)) { const ok = list.filter(isDraft).slice(0, MAX_DRAFTS); if (ok.length) m.set(id, ok); }
    }
    drafts.value = m;
  }
  const layout = read(LAYOUT_KEY);
  if (layout === "split" || layout === "unified") changesLayout.value = layout;
}
restoreChanges();

function setOpen(id: string, on: boolean): void {
  const next = new Set(changesOpen.value);
  if (on) next.add(id); else next.delete(id);
  changesOpen.value = next;
  store(OPEN_KEY, [...next]);
}

function setDrafts(id: string, list: readonly DraftComment[]): void {
  const next = new Map(drafts.value);
  if (list.length) next.set(id, list); else next.delete(id);
  drafts.value = next;
  store(DRAFTS_KEY, Object.fromEntries(next));
}

export function setChangesLayout(layout: "unified" | "split"): void {
  changesLayout.value = layout;
  store(LAYOUT_KEY, layout);
}

function putState(id: string, patch: Partial<ChangesState>): void {
  const cur = changesOf.value.get(id) ?? { data: null, loading: false, error: null };
  changesOf.value = new Map(changesOf.value).set(id, { ...cur, ...patch });
}

function putCount(id: string, s: ChangesSummary): void {
  const cur = changeCounts.value.get(id);
  if (cur && cur.files === s.files && cur.added === s.added && cur.removed === s.removed) return;
  changeCounts.value = new Map(changeCounts.value).set(id, s);
}

const summaryOf = (c: ChatChanges): ChangesSummary => ({ files: c.files.length, added: c.added, removed: c.removed });

/** Answers that come back after a newer question was asked are dropped. */
const asked = new Map<string, number>();
const ask = (id: string) => { const n = (asked.get(id) ?? 0) + 1; asked.set(id, n); return n; };

/** The header's counts; an older agent cannot answer and the counter stays away. */
export async function loadSummary(id: string): Promise<void> {
  if (changesOpen.value.has(id)) return loadChanges(id);
  const c = agentClient();
  if (!c) return;
  const n = ask(id);
  try {
    const s = await c.request<ChangesSummary>("_localcode/changes/summary", { sessionId: id });
    if (asked.get(id) === n) putCount(id, s);
  } catch { /* no counter */ }
}

/** The files and their hunks, for the panel. */
export async function loadChanges(id: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  const n = ask(id);
  putState(id, { loading: true });
  try {
    const data = await c.request<ChatChanges>("_localcode/changes/list", { sessionId: id });
    if (asked.get(id) !== n) return;
    putState(id, { data, loading: false, error: null });
    putCount(id, summaryOf(data));
  } catch (e) {
    if (asked.get(id) === n) putState(id, { loading: false, error: errText(e) });
  }
}

export function openChanges(id: string): void {
  setOpen(id, true);
  void loadChanges(id);
}

export function closeChanges(id: string): void {
  setOpen(id, false);
}

export function toggleChanges(id: string): void {
  if (changesOpen.value.has(id)) closeChanges(id); else openChanges(id);
}

/**
 * Takes a file (or, with `hunk`, one change of it) back to how it was before the chat changed it.
 * The agent checks the file is still what you saw; a refusal lands in the chat as an error.
 */
export async function revertChange(id: string, file: ChangedFile, hunk?: number): Promise<boolean> {
  const c = agentClient();
  if (!c || reverting.value.has(id)) return false;
  reverting.value = new Set(reverting.value).add(id);
  try {
    const data = await c.request<ChatChanges>("_localcode/changes/revert", {
      sessionId: id, path: file.path, hash: file.hash, ...(hunk !== undefined ? { hunk } : {}),
    });
    ask(id);
    putState(id, { data, loading: false, error: null });
    putCount(id, summaryOf(data));
    return true;
  } catch (e) {
    const s = chatState(id);
    s.value = addNotice(s.value, `Could not revert ${file.path}: ${errText(e)}`, "error");
    void loadChanges(id);
    return false;
  } finally {
    const next = new Set(reverting.value);
    next.delete(id);
    reverting.value = next;
  }
}

export function addComment(id: string, d: DraftComment): void {
  const text = d.text.trim().slice(0, MAX_TEXT);
  if (!text) return;
  const list = drafts.value.get(id) ?? [];
  if (list.length >= MAX_DRAFTS) { showNote(`At most ${MAX_DRAFTS} comments at once. Send these first.`, 4000); return; }
  setDrafts(id, [...list, { ...d, text }]);
}

export function removeComment(id: string, index: number): void {
  const list = drafts.value.get(id) ?? [];
  setDrafts(id, list.filter((_, i) => i !== index));
}

export function clearComments(id: string): void {
  setDrafts(id, []);
}

/** "line 12", "lines 12 to 14", with "removed" for lines that are gone. */
export function whereOf(d: Pick<DraftComment, "side" | "line" | "end">): string {
  const removed = d.side === "old" ? "removed " : "";
  return d.end > d.line ? `${removed}lines ${d.line} to ${d.end}` : `${removed}line ${d.line}`;
}

/** A code fence longer than any run of backticks inside. */
function fence(lines: readonly string[]): string {
  let n = 3;
  for (const l of lines) for (const m of l.matchAll(/`+/g)) n = Math.max(n, m[0].length + 1);
  return "`".repeat(n);
}

/** Your comments as one message, as the agent's /diff send words it: file and lines, the lines in a fence, the comment. */
export function commentsMessage(list: readonly DraftComment[]): string {
  const blocks = list.map((d) => {
    const snippet = d.snippet.map((l) => l.replace(/\r$/, ""));
    const f = fence(snippet);
    return [`${d.path}, ${whereOf(d)}:`, ...(snippet.length ? [f, ...snippet, f] : []), d.text.trim()].join("\n");
  });
  return ["Comments on your changes:", ...blocks].join("\n\n");
}

/**
 * "Send to agent": the comments go to the chat as your own message, seen in the chat like any you
 * type. While the agent works the message waits for its turn to end (the queue). They are dropped
 * once the message is on its way; a refused send keeps them.
 */
export async function sendComments(id: string): Promise<boolean> {
  const list = drafts.value.get(id) ?? [];
  if (!list.length) return false;
  const text = commentsMessage(list);
  let started = false;
  const onStart = () => { started = true; setDrafts(id, []); };
  if (chatState(id).value.running) {
    void queueSend(id, text, [], onStart);
    return true;
  }
  // The panel sits in the chat it belongs to: beside others, that column takes the focus to send.
  if (activeId.value !== id) activeId.value = id;
  const sent = await send(text, [], onStart);
  if (sent || started) return true;
  // Not sent (the agent is not ready): the message waits in the composer instead.
  fillComposer(id, text, []);
  focusComposer.value++;
  setDrafts(id, []);
  return false;
}
