import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import type { ChatSearchHit, ChatSearchResult } from "../acp/types";
import type { Item } from "./chat";
import { agentClient, openChat } from "./app";
import { canOpenBeside, openBeside } from "./split";

// Full text search over every chat (`_localcode/chats/search`): what the palette and the sidebar
// show under their title matches, and the jump to the place once a found chat opens. The agent
// reads the chats; nothing here reaches the network. Only the newest search counts: the agent
// stops an older one, and an answer that comes late is dropped here too.

/** Shorter queries match nearly every chat; the title filter covers them. */
export const SEARCH_MIN = 2;
/** Typing settles this long before a search goes out. */
export const SEARCH_WAIT_MS = 160;

export const NO_SEARCH = "This agent version cannot search inside chats. Update LocalCode.";
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const tooOld = (e: unknown) => /method not found|unknown method/i.test(errText(e));

let asked = 0;

/** Asks the agent; null when a newer search came after it, it was stopped, or the agent is not there. */
export async function searchChats(query: string, limit = 30): Promise<ChatSearchResult | null> {
  const ask = ++asked;
  const c = agentClient();
  if (!c || query.trim().length < SEARCH_MIN) return null;
  const r = await c.request<ChatSearchResult | { cancelled: true }>("_localcode/chats/search", { query: query.trim(), limit });
  if (ask !== asked || "cancelled" in r) return null;
  return r;
}

export interface ContentSearch { hits: ChatSearchHit[]; terms: string[]; busy: boolean; error: string | null }
const IDLE: ContentSearch = { hits: [], terms: [], busy: false, error: null };

/**
 * The chats whose text has every word of `query`, for a list that shows them under its own
 * matches. The hits of the last search stay while the next one runs, so the list does not jump.
 */
export function useContentSearch(query: string, limit = 30): ContentSearch {
  const [state, setState] = useState<ContentSearch>(IDLE);
  useEffect(() => {
    const q = query.trim();
    // Without the agent there is nothing to ask: only the titles count.
    if (q.length < SEARCH_MIN || !agentClient()) { setState(IDLE); return; }
    let live = true;
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      searchChats(q, limit).then(
        // Null: the other list searched since (the agent runs one search at a time); what was found stays.
        (r) => { if (live) setState((s) => (r ? { hits: r.hits, terms: r.terms, busy: false, error: null } : { ...s, busy: false })); },
        (e) => { if (live) setState({ hits: [], terms: [], busy: false, error: tooOld(e) ? NO_SEARCH : errText(e) }); },
      );
    }, SEARCH_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [query, limit]);
  return state;
}

/** Where to go once a chat found by the search is on screen. */
export interface JumpTarget { chatId: string; terms: string[]; anchor?: string; nth?: number }

/** Taken by the chat's transcript (ChatView.tsx) once its messages are there. */
export const jumpTarget = signal<JumpTarget | null>(null);

/** Opens the chat a hit is in and goes to the place; beside the open chat with Ctrl or Cmd. */
export function openHit(hit: ChatSearchHit, terms: string[], beside = false): void {
  jumpTarget.value = hit.where === "message" ? { chatId: hit.id, terms, anchor: hit.anchor, nth: hit.nth } : null;
  if (beside && canOpenBeside(hit.id)) openBeside(hit.id);
  else void openChat(hit.id);
}

const lower = (s: string) => s.toLowerCase();

/** How often `term` is in `text` before `end`. */
function countBefore(text: string, term: string, end: number): number {
  let n = 0;
  for (let at = text.indexOf(term); at >= 0 && at < end; at = text.indexOf(term, at + term.length)) n++;
  return n;
}

/**
 * The message the search meant, and which occurrence of which word in it: the `nth` message that
 * holds the anchor (the last one there is, if fewer), else the first that has a word.
 */
export function findTarget(items: readonly Item[], t: JumpTarget): { itemId: string; term: string; occurrence: number } | null {
  const texts = items.filter((i): i is Extract<Item, { type: "user" | "assistant" }> => i.type === "user" || i.type === "assistant");
  const terms = t.terms.map(lower).filter(Boolean);
  if (!terms.length) return null;
  if (t.anchor) {
    const holding = texts.filter((i) => i.text.includes(t.anchor!));
    const it = holding[Math.min(t.nth ?? 0, holding.length - 1)];
    if (it) {
      const low = lower(it.text);
      const anchorAt = it.text.indexOf(t.anchor);
      const inAnchor = lower(t.anchor);
      const term = terms.find((w) => inAnchor.includes(w)) ?? terms[0];
      const at = inAnchor.indexOf(term);
      return { itemId: it.id, term, occurrence: at < 0 ? 0 : countBefore(low, term, anchorAt + at) };
    }
  }
  for (const it of texts) {
    const low = lower(it.text);
    const term = terms.find((w) => low.includes(w));
    if (term) return { itemId: it.id, term, occurrence: 0 };
  }
  return null;
}

/**
 * The `occurrence`-th place `term` is in the text under `root` (as shown, case ignored), as a
 * range across the text nodes it spans; the last one when there are fewer (what is shown may
 * differ a little from the message's text, so the nearest one counts).
 */
export function rangeOf(root: Element, term: string, occurrence: number): Range | null {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    // A thought folded away is not where the eye goes.
    if (n.parentElement?.closest(".thinking")) continue;
    nodes.push(n as Text);
    text += (n as Text).data;
  }
  const low = lower(text);
  const want = lower(term);
  if (!want || low.length !== text.length) return null;
  const starts: number[] = [];
  for (let at = low.indexOf(want); at >= 0; at = low.indexOf(want, at + want.length)) starts.push(at);
  if (!starts.length) return null;
  const start = starts[Math.min(occurrence, starts.length - 1)];
  const end = start + want.length;
  const range = doc.createRange();
  let pos = 0;
  let set = false;
  for (const n of nodes) {
    const next = pos + n.data.length;
    if (!set && start < next) { range.setStart(n, start - pos); set = true; }
    if (set && end <= next) { range.setEnd(n, end - pos); return range; }
    pos = next;
  }
  return null;
}
