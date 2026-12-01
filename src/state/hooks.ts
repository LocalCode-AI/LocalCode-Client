import { signal } from "@preact/signals";
import type { HooksList } from "../acp/types";
import { agentClient } from "./app";

// The hooks the agent runs, as `_localcode/hooks/list` reports them for one folder. Shown in
// Settings only: they are edited in the config files, not here.

/** The last answer; null before one arrives. */
export const hooks = signal<HooksList | null>(null);
/** Why the list could not be loaded; null when it was. */
export const hooksError = signal<string | null>(null);

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** Asks the agent for the user's hooks and those of `cwd` (null: no project folder). */
export async function loadHooks(cwd: string | null): Promise<void> {
  const c = agentClient();
  if (!c) {
    hooksError.value = "The agent is not running.";
    return;
  }
  try {
    hooks.value = await c.request<HooksList>("_localcode/hooks/list", cwd ? { cwd } : {});
    hooksError.value = null;
  } catch (e) {
    // An agent from before hooks does not know the method: say so plainly.
    hooksError.value = /method not found|unknown method/i.test(errText(e)) ? "This agent version has no hooks. Update LocalCode." : errText(e);
  }
}

/** "edit, shell" or "all tools" for tool events; "" for turn events. */
export function hookScope(h: { event: string; match: string }): string {
  if (h.match) return h.match;
  return h.event === "preToolUse" || h.event === "postToolUse" ? "all tools" : "";
}
