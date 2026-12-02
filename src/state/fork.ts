import type { ChatSummary } from "../acp/types";
import { agentClient, agentStatus, chats, openChat } from "./app";
import { canOpenBeside, openBeside } from "./split";
import { showNote } from "./ui";

/**
 * Fork a chat (`_localcode/chats/fork`): the chat up to now, or up to one of your messages and its
 * answer, copied into a new chat named "<title> (fork)". The original stays as it is. A chat on a
 * branch of its own can give the fork a new branch too (`worktree`); without, the fork works in the
 * project folder. Chats with other agents cannot be forked: their history lives in that agent.
 */

export interface ForkOptions {
  /** Your message number (from 0) to fork up to, with its answer; none: the whole chat. */
  turn?: number;
  /** A new branch of its own, from where the original's branch is now. */
  worktree?: boolean;
  /** Open it beside the chat on screen (Ctrl or Cmd with the click). */
  beside?: boolean;
}

/** Whether chat `id` can be forked: a LocalCode chat, not one with another agent. */
export function canFork(chat: Pick<ChatSummary, "agent"> | undefined): boolean {
  return !!chat && !chat.agent;
}

/** "/fork", "/fork 3", "/branch worktree": your message number from 1 and the worktree wish; null when it is no fork. */
export function forkCommand(text: string): { message?: number; worktree: boolean } | { error: string } | null {
  const m = /^\/(?:fork|branch)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  let message: number | undefined;
  let worktree = false;
  for (const word of (m[1] ?? "").trim().split(/\s+/).filter(Boolean)) {
    if (/^\d{1,6}$/.test(word) && message === undefined && Number(word) >= 1) message = Number(word);
    else if (word === "worktree" || word === "--worktree") worktree = true;
    else return { error: "Use /fork, /fork <number of your message> or /fork worktree." };
  }
  return { ...(message !== undefined ? { message } : {}), worktree };
}

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** A summary as the agent sent it, made safe to keep; null when it is none. */
function cleanSummary(raw: unknown): ChatSummary | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r.id !== "string" || typeof r.title !== "string" || typeof r.cwd !== "string") return null;
  const mode = r.mode === "plan" || r.mode === "debug" ? r.mode : "build";
  const w = r.worktree as Record<string, unknown> | undefined;
  return {
    id: r.id, title: r.title.slice(0, 200), cwd: r.cwd, mode, kind: r.kind === "chat" ? "chat" : "code",
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.now(),
    ...(w && typeof w.branch === "string" && typeof w.base === "string" && typeof w.project === "string"
      ? { worktree: { branch: w.branch, base: w.base, project: w.project } } : {}),
  };
}

/** Forks chat `id` and opens the fork (beside the chat on screen with `beside`). Resolves its id, or null after saying why not. */
export async function forkChat(id: string, opts: ForkOptions = {}): Promise<string | null> {
  const chat = chats.value.find((c) => c.id === id);
  if (!canFork(chat)) { showNote("Chats with other agents cannot be forked."); return null; }
  const c = agentClient();
  if (!c) { showNote(agentStatus.value.error ?? "The agent is not running."); return null; }
  let made: ChatSummary | null;
  try {
    made = cleanSummary(await c.request<unknown>("_localcode/chats/fork", {
      sessionId: id, ...(opts.turn !== undefined ? { turn: opts.turn } : {}), ...(opts.worktree ? { worktree: true } : {}),
    }));
  } catch (e) {
    showNote(`Could not fork: ${errText(e)}`, 4000);
    return null;
  }
  if (!made) { showNote("Could not fork: the agent sent no chat."); return null; }
  const fork = made;
  chats.value = [fork, ...chats.value.filter((x) => x.id !== fork.id)];
  if (opts.beside && canOpenBeside(fork.id)) openBeside(fork.id);
  else await openChat(fork.id);
  return fork.id;
}
