import type { Item } from "../state/chat";

export type AssistantItem = Extract<Item, { type: "assistant" }>;

/** One user message and the agent's work that hangs off it on the thread. */
export interface Turn {
  key: string;
  user?: Extract<Item, { type: "user" }>;
  steps: Item[];
  /** The closing text, drawn at the thread's end with the corner tick. */
  answer?: AssistantItem;
  /** No answer came (failed, cancelled, an error), so Retry goes at the thread's end instead. */
  retryAtEnd: boolean;
}

export function groupTurns(items: Item[]): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | null = null;
  for (const it of items) {
    if (it.type === "user") {
      cur = { key: it.id, user: it, steps: [], retryAtEnd: false };
      turns.push(cur);
    } else {
      if (!cur) { cur = { key: `pre-${it.id}`, steps: [], retryAtEnd: false }; turns.push(cur); }
      cur.steps.push(it);
    }
  }
  for (const t of turns) {
    // Notices (a stop reason, an error) may follow the answer; any other step means the turn went on.
    for (let i = t.steps.length - 1; i >= 0; i--) {
      const s = t.steps[i];
      if (s.type === "notice") continue;
      if (s.type === "assistant" && s.text.trim()) t.answer = s;
      break;
    }
    // Another agent's message is not yours to send again.
    t.retryAtEnd = !t.answer && Boolean(t.user) && t.user!.from === undefined;
  }
  return turns;
}

/** The user message that started the turn at `index` (or the nearest one before it), for Retry. */
export function userBefore(turns: Turn[], index: number): Turn["user"] {
  for (let i = index; i >= 0; i--) if (turns[i].user) return turns[i].user;
  return undefined;
}
