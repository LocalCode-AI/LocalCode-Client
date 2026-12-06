import { activeId, cancel, chatState, page } from "./state/app";
import type { Item } from "./state/chat";
import { escapeSkills } from "./state/skills";
import { focusComposer, headerPicker, paletteOpen, showNote, sidebarOpen } from "./state/ui";
import { toggleMaximize } from "./state/split";
import { toggleOverview } from "./state/overview";
import { copyText, startNewChat } from "./ui/actions";
import { closeOpenBtw, openBtw } from "./state/btw";
import { cancelDictation, toggleDictation } from "./state/voice";
import { chats } from "./state/app";
import { togglePreview } from "./state/preview";
import { terminalOpen, toggleTerminal } from "./state/terminal";
import { quitApp } from "./state/tray";

export type Shortcut = "new-chat" | "palette" | "settings" | "sidebar" | "copy-answer" | "maximize" | "overview" | "btw" | "dictate" | "preview" | "terminal" | "quit";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** "Ctrl+K" on Windows and Linux, "Cmd+K" on a Mac. */
export const keyLabel = (key: string, shift = false) => `${isMac ? "Cmd" : "Ctrl"}+${shift ? "Shift+" : ""}${key}`;

/** Whether the platform's command key is held with a click: Cmd on a Mac, Ctrl elsewhere. */
export const commandKey = (e: { ctrlKey: boolean; metaKey: boolean }, mac = isMac) => (mac ? e.metaKey : e.ctrlKey);

// Q quits for real: closing the window only hides it in the tray (src/state/tray.ts).
const PLAIN: Record<string, Shortcut> = { n: "new-chat", k: "palette", ",": "settings", b: "sidebar", q: "quit" };
// With Shift: copy the answer, a tile of the grid alone and back, the overview of all chats, a side question, dictation.
const SHIFTED: Record<string, Shortcut> = { c: "copy-answer", m: "maximize", o: "overview", b: "btw", d: "dictate", p: "preview" };

/**
 * Which app shortcut a key press is: Cmd on a Mac, Ctrl elsewhere. On a Mac, Ctrl+N, B and K
 * move the caret in text fields, so Ctrl combinations stay theirs.
 */
export function shortcutOf(e: KeyboardEvent, mac = isMac): Shortcut | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey || e.isComposing) return null;
  const k = e.key.toLowerCase();
  // The terminal panel: J wherever the keyboard has it, and ` (the key left of 1) as editors have it.
  if (!e.shiftKey && (k === "j" || e.code === "Backquote")) return "terminal";
  if (e.shiftKey) return SHIFTED[k] ?? null;
  return PLAIN[k] ?? null;
}

// These own their Escape (close a list, undo an edit, close a modal dialog), so it must not also stop the task.
const OWN_ESCAPE = "[role=listbox], [role=menu], .picker, .row-menu, .palette, input, select, [contenteditable=true], .xterm, dialog[open]";

/** Whether Escape is free for the window: closing what is open, or stopping the task. */
export function escapeApplies(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  // A modal dialog closes itself on Escape; the page under it stays.
  if (document.querySelector("dialog[open]")) return false;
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
  // A side question's card closes before a task stops.
  // A recording is dropped (a transcription let go) before a side question closes or a task stops.
  if (cancelDictation()) return true;
  if (closeOpenBtw()) return true;
  const id = activeId.value;
  if (id && chatState(id).value.running) { cancel(); return true; }
  return false;
}

const RUN: Record<Shortcut, () => void> = {
  // The terminal panel under the chat: shows (with a first terminal in the chat's folder) or hides.
  terminal: () => {
    if (page.value !== "chat") return;
    paletteOpen.value = false;
    const hiding = terminalOpen.value;
    toggleTerminal();
    // The keys go back to the message being written.
    if (hiding) focusComposer.value++;
  },
  "new-chat": () => { paletteOpen.value = false; void startNewChat(); },
  quit: () => quitApp(),
  palette: () => { paletteOpen.value = !paletteOpen.value; },
  settings: () => { paletteOpen.value = false; page.value = "settings"; },
  sidebar: () => { sidebarOpen.value = !sidebarOpen.value; },
  "copy-answer": () => void copyLastAnswer(),
  maximize: () => {
    if (page.value !== "chat") return;
    if (!toggleMaximize()) showNote("Open a chat beside this one first");
  },
  overview: () => { paletteOpen.value = false; toggleOverview(); },
  // The preview at the right edge, opened empty for an address or closed (Preview.tsx).
  preview: () => { paletteOpen.value = false; togglePreview(); },
  // Dictation into the open chat's composer: starts, or stops and transcribes.
  dictate: () => {
    const id = activeId.value;
    if (page.value !== "chat" || !id) return;
    toggleDictation(id);
  },
  btw: () => {
    const id = activeId.value;
    const chat = id ? chats.value.find((c) => c.id === id) : undefined;
    if (page.value !== "chat" || !id || !chat) return;
    if (chat.agent) { showNote("Side questions work in LocalCode chats only"); return; }
    paletteOpen.value = false;
    openBtw(id);
  },
};

/** Whether a key press happened in the terminal panel's shell. */
const inTerminal = (e: KeyboardEvent) => e.target instanceof Element && !!e.target.closest(".term-panel .xterm");

/** Window-wide shortcuts; returns the cleanup. */
export function installShortcuts(): () => void {
  const key = (e: KeyboardEvent) => {
    const s = shortcutOf(e);
    // In the terminal its keys are the shell's (Ctrl+B, Ctrl+K, Ctrl+N edit the line there); only
    // the terminal's own shortcut gets out.
    if (s && s !== "terminal" && inTerminal(e)) return;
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
