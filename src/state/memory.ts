import { signal } from "@preact/signals";
import type { MemoryView } from "../acp/types";
import { agentClient } from "./app";

// Your notes for every project (`_localcode/memory/*`): the bullet points of
// ~/.localcode/LOCALCODE.md, which go with every task in every project and quick chat. Settings >
// Agent > Memory lists them, adds one and removes one; the agent writes the file.

export const memory = signal<MemoryView | null>(null);
/** Why the notes cannot be shown; null when they can. */
export const memoryError = signal<string | null>(null);

export const NO_MEMORY = "This agent version cannot list your notes. Update LocalCode.";
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const tooOld = (e: unknown) => /method not found|unknown method/i.test(errText(e));

let asked = 0;

/** Reads the notes; only the newest answer counts. */
export async function loadMemory(): Promise<void> {
  const c = agentClient();
  if (!c) { memoryError.value = "The agent is not running."; return; }
  const ask = ++asked;
  try {
    const r = await c.request<MemoryView>("_localcode/memory/get", {});
    if (ask !== asked) return;
    memory.value = r;
    memoryError.value = null;
  } catch (e) {
    if (ask !== asked) return;
    memoryError.value = tooOld(e) ? NO_MEMORY : errText(e);
  }
}

/** Sends a change; resolves with the agent's refusal, or null when the notes now show it. */
async function change(method: string, params: unknown): Promise<string | null> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  const ask = ++asked;
  try {
    const r = await c.request<MemoryView>(method, params);
    if (ask === asked) { memory.value = r; memoryError.value = null; }
    return null;
  } catch (e) {
    // The list may be out of date (a note changed in the file): show the file as it is.
    if (ask === asked) void loadMemory();
    return tooOld(e) ? NO_MEMORY : errText(e);
  }
}

export function addMemory(text: string): Promise<string | null> {
  return change("_localcode/memory/add", { text });
}

/** Removes note `index`, only while it still reads `note`. */
export function removeMemory(index: number, note: string): Promise<string | null> {
  return change("_localcode/memory/remove", { index, note });
}
