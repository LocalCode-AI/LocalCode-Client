import { signal } from "@preact/signals";
import { agentClient } from "./app";

/**
 * Accept edits, per chat, as in Claude Code: file changes inside the chat's folder go through
 * without the card; commands, the web and everything outside the folder still ask. The agent keeps
 * it for as long as it runs (src/acp/acceptEdits.ts); the page asks it again after a reload.
 */
export const acceptEdits = signal<ReadonlyMap<string, boolean>>(new Map());

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

function put(chatId: string, on: boolean): void {
  const next = new Map(acceptEdits.value);
  if (on) next.set(chatId, true); else next.delete(chatId);
  acceptEdits.value = next;
}

/** Turns it on or off for a chat; the reason when the agent refused. */
export async function setAcceptEdits(chatId: string, on: boolean): Promise<string | null> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    const r = await c.request<{ on: boolean }>("_localcode/acceptEdits", { sessionId: chatId, on });
    put(chatId, r.on);
    return null;
  } catch (e) {
    return errText(e);
  }
}

/** What the agent has for a chat (after a reload of the page). */
export async function readAcceptEdits(chatId: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const r = await c.request<{ on: boolean }>("_localcode/acceptEdits", { sessionId: chatId });
    put(chatId, r.on);
  } catch { /* a chat the agent has not opened yet: off */ }
}
