import { signal } from "@preact/signals";
import type { WorktreeMerge, WorktreeReview, WorktreeView } from "../acp/types";
import { agentClient, chats, chatState, onBeforeSend, titleGuess } from "./app";
import { addNotice } from "./chat";

/**
 * A LocalCode project chat on a branch of its own: the agent made a git worktree with a branch
 * `localcode/<name>` and the chat works there until it is merged, kept or discarded. Nothing here
 * merges or deletes by itself; each of those is a click (and for merge and discard a Yes).
 */

/** What the agent last said about each chat's branch; a chat it was not asked about yet has none. */
export const worktrees = signal<ReadonlyMap<string, WorktreeView>>(new Map());
/** Empty chats whose first message should start a branch ("Separate branch" is on). */
export const branchWanted = signal<ReadonlySet<string>>(new Set());
/** Chats with a branch action on its way (creating, merging, keeping, discarding). */
export const branchBusy = signal<ReadonlySet<string>>(new Set());

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

const withItem = <T>(set: ReadonlySet<T>, item: T, on: boolean): ReadonlySet<T> => {
  if (set.has(item) === on) return set;
  const next = new Set(set);
  if (on) next.add(item); else next.delete(item);
  return next;
};

function noteError(id: string, text: string): void {
  const s = chatState(id);
  s.value = addNotice(s.value, text, "error");
}

/** Keeps the agent's word on a chat, and its folder and branch in the chat list. */
function apply(id: string, view: WorktreeView): void {
  worktrees.value = new Map(worktrees.value).set(id, view);
  const w = view.worktree;
  chats.value = chats.value.map((c) => {
    if (c.id !== id) return c;
    const { worktree: _old, ...rest } = c;
    return { ...rest, cwd: view.cwd || c.cwd, ...(w ? { worktree: { branch: w.branch, base: w.base, project: w.project } } : {}) };
  });
}

/** Asks the agent whether the chat can have a branch and which one it has; an older agent cannot answer and offers none. */
export async function loadWorktree(id: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    apply(id, await c.request<WorktreeView>("_localcode/worktree/status", { sessionId: id }));
  } catch {
    worktrees.value = new Map(worktrees.value).set(id, { available: false, cwd: "" });
  }
}

export function setBranchWanted(id: string, on: boolean): void {
  branchWanted.value = withItem(branchWanted.value, id, on);
}

async function busy<T>(id: string, fn: () => Promise<T>): Promise<T> {
  branchBusy.value = withItem(branchBusy.value, id, true);
  try { return await fn(); } finally { branchBusy.value = withItem(branchBusy.value, id, false); }
}

/**
 * Before a chat's first message: with "Separate branch" on, the branch comes first and is named
 * after the message. If it cannot be made, the message does not go out (so it never lands in your
 * folder by surprise) and the reason shows in the chat.
 */
async function beforeFirstMessage(id: string, text: string): Promise<string | null> {
  if (!branchWanted.value.has(id) || worktrees.value.get(id)?.worktree) return null;
  if (branchBusy.value.has(id)) return "The branch is still being created.";
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    const view = await busy(id, () => c.request<WorktreeView>("_localcode/worktree/create", { sessionId: id, name: titleGuess(text) }));
    apply(id, view);
    setBranchWanted(id, false);
    return null;
  } catch (e) {
    return `Could not start a separate branch: ${errText(e)}`;
  }
}
onBeforeSend(beforeFirstMessage);

/** What the chat's branch changed since it left its base; null (with a note in the chat) when the agent could not say. */
export async function reviewBranch(id: string): Promise<WorktreeReview | null> {
  const c = agentClient();
  if (!c) return null;
  try {
    return await busy(id, () => c.request<WorktreeReview>("_localcode/worktree/review", { sessionId: id }));
  } catch (e) {
    noteError(id, `Could not review the branch: ${errText(e)}`);
    return null;
  }
}

/** Runs a branch action; the agent writes what happened into the chat, a refusal lands there as an error. */
async function act(id: string, method: "merge" | "keep" | "discard"): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const view = await busy(id, () => c.request<WorktreeView | WorktreeMerge>(`_localcode/worktree/${method}`, { sessionId: id }));
    apply(id, view);
  } catch (e) {
    noteError(id, errText(e));
  }
}

export const mergeBranch = (id: string) => act(id, "merge");
export const keepBranch = (id: string) => act(id, "keep");
export const discardBranch = (id: string) => act(id, "discard");
