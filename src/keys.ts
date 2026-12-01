import { activeId, cancel, chatState, page } from "./state/app";
import type { Item } from "./state/chat";
import { escapeSkills } from "./state/skills";
import { headerPicker, paletteOpen, showNote, sidebarOpen } from "./state/ui";
import { copyText, startNewChat } from "./ui/actions";

export type Shortcut = "new-chat" | "palette" | "settings" | "sidebar" | "copy-answer";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** "Ctrl+K" on Windows and Linux, "Cmd+K" on a Mac. */
export const keyLabel = (key: string, shift = false) => `${isMac ? "Cmd" : "Ctrl"}+${shift ? "Shift+" : ""}${key}`;

const PLAIN: Record<string, Shortcut> = { n: "new-chat", k: "palette", ",": "settings", b: "sidebar" };

/**
 * Which app shortcut a key press is: Cmd on a Mac, Ctrl elsewhere. On a Mac, Ctrl+N, B and K
 * move the caret in text fields, so Ctrl combinations stay theirs.
 */
export function shortcutOf(e: KeyboardEvent, mac = isMac): Shortcut | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey || e.isComposing) return null;
  const k = e.key.toLowerCase();
  if (e.shiftKey) return k === "c" ? "copy-answer" : null;
  return PLAIN[k] ?? null;
}

// These own their Escape (close a list, undo an edit), so it must not also stop the task.
const OWN_ESCAPE = "[role=listbox], [role=menu], .picker, .row-menu, .palette, input, select, [contenteditable=true]";

/** Whether Escape is free for the window: closing what is open, or stopping the task. */
export function escapeApplies(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const target = e.target instanceof Element ? e.target : null;
  return !target?.closest(OWN_ESCAPE);
}

/** The newest answer text in a chat. */
export function lastAnswer(items: Item[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === "assistant" && it.text.trim()) return it.text;
  }
  return null;
}

export async function copyLastAnswer(): Promise<void> {
  const id = activeId.value;
  const text = id ? lastAnswer(chatState(id).value.items) : null;
  if (!text) return showNote("No answer to copy");
  showNote((await copyText(text)) ? "Copied" : "Could not copy");
}

/** Escape closes the nearest open thing first and only then stops a running task. */
function escape(): boolean {
  if (paletteOpen.value) { paletteOpen.value = false; return true; }
  if (headerPicker.value) { headerPicker.value = null; return true; }
  // The Skills page closes its question or an unchanged editor before the page itself.
  if (page.value === "skills" && escapeSkills(false)) return true;
  if (page.value !== "chat") { page.value = "chat"; return true; }
  const id = activeId.value;
  if (id && chatState(id).value.running) { cancel(); return true; }
  return false;
}

const RUN: Record<Shortcut, () => void> = {
  "new-chat": () => { paletteOpen.value = false; void startNewChat(); },
  palette: () => { paletteOpen.value = !paletteOpen.value; },
  settings: () => { paletteOpen.value = false; page.value = "settings"; },
  sidebar: () => { sidebarOpen.value = !sidebarOpen.value; },
  "copy-answer": () => void copyLastAnswer(),
};

/** Window-wide shortcuts; returns the cleanup. */
export function installShortcuts(): () => void {
  const key = (e: KeyboardEvent) => {
    const s = shortcutOf(e);
    if (s) {
      e.preventDefault();
      RUN[s]();
      return;
    }
    if (e.key === "Escape" && escapeApplies(e) && escape()) e.preventDefault();
  };
  window.addEventListener("keydown", key);
  return () => window.removeEventListener("keydown", key);
}
