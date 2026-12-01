import { effect, signal } from "@preact/signals";
import { booted, chats } from "./app";

const PINNED = "localcode.pinned";

function stored(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(PINNED) ?? "[]");
    return Array.isArray(kept) ? [...new Set(kept.filter((id): id is string => typeof id === "string"))] : [];
  } catch { return []; }
}

/** The chats pinned to the top of the sidebar, the one pinned last first. Kept across starts. */
export const pinned = signal<readonly string[]>(stored());

function keep(next: readonly string[]): void {
  pinned.value = next;
  try { localStorage.setItem(PINNED, JSON.stringify(next)); } catch { /* pinned for this run only */ }
}

export const isPinned = (id: string): boolean => pinned.value.includes(id);

export function pin(id: string): void {
  if (!isPinned(id)) keep([id, ...pinned.value]);
}

export function unpin(id: string): void {
  if (isPinned(id)) keep(pinned.value.filter((x) => x !== id));
}

export function togglePin(id: string): void {
  if (isPinned(id)) unpin(id); else pin(id);
}

/** Keeps only the pins of `ids`, the chats that still exist. */
export function prunePins(ids: Iterable<string>): void {
  const live = new Set(ids);
  const next = pinned.peek().filter((id) => live.has(id));
  if (next.length !== pinned.peek().length) keep(next);
}

// A chat deleted elsewhere loses its pin with the next list. Only a list the agent sent counts: before
// the start finished, or with an agent that sent nothing, the list says nothing about what is gone.
effect(() => {
  const list = chats.value;
  if (booted.value && list.length) prunePins(list.map((c) => c.id));
});
