import { signal } from "@preact/signals";

/**
 * The agents whose chats are folded away in the sidebar's Agents area (Claude Code, Codex, ...).
 * Kept on this computer, so a folded agent stays folded after a restart.
 */
const KEY = "localcode.foldedAgents";

const read = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  } catch { return []; }
};

export const foldedAgents = signal<string[]>(read());

export function toggleAgentFold(kind: string): void {
  const cur = foldedAgents.value;
  foldedAgents.value = cur.includes(kind) ? cur.filter((k) => k !== kind) : [...cur, kind];
  try { localStorage.setItem(KEY, JSON.stringify(foldedAgents.value)); } catch { /* private mode */ }
}
