import { signal } from "@preact/signals";
import type { ContextReport } from "../acp/types";
import { agentClient } from "./app";

// What fills a chat's context window, as `_localcode/context` breaks it down. The composer's
// token counter opens it, and so does the /context command.

/** The chat whose breakdown is open; null when none is. */
export const contextOpen = signal<string | null>(null);

export function toggleContext(chatId: string): void {
  contextOpen.value = contextOpen.value === chatId ? null : chatId;
}

export function closeContext(): void {
  contextOpen.value = null;
}

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const tooOld = (e: unknown) => /method not found|unknown method/i.test(errText(e));
export const NO_CONTEXT = "This agent version cannot break the context down. Update LocalCode.";

/** The breakdown for `chatId`, or a sentence saying why there is none. */
export async function loadContext(chatId: string): Promise<ContextReport | string> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    return await c.request<ContextReport>("_localcode/context", { sessionId: chatId });
  } catch (e) {
    return tooOld(e) ? NO_CONTEXT : errText(e);
  }
}
