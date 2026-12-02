import { signal } from "@preact/signals";
import { invoke } from "@tauri-apps/api/core";

// Quick entry's settings, kept by the shell (src-tauri/src/quick.rs, quick.json), which also holds
// the system-wide shortcut: the shortcut, whether it is on, and whether the window closes when
// another one takes the focus.

export interface QuickPrefs {
  shortcut: string;
  enabled: boolean;
  closeOnBlur: boolean;
  /** Registered with the system right now. */
  active: boolean;
  /** Why it is not, when it should be. */
  error: string | null;
  /** LOCALCODE_NO_GLOBAL_SHORTCUT is set for this run. */
  offByEnv: boolean;
}

export const DEFAULT_SHORTCUT = "Ctrl+Alt+Space";

/** Null outside the desktop app (a browser in development), where there is no quick entry. */
export const quickPrefs = signal<QuickPrefs | null>(null);

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const message = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? e);

export async function loadQuickPrefs(): Promise<void> {
  if (!inTauri()) return;
  try { quickPrefs.value = await invoke<QuickPrefs>("quick_get"); } catch { quickPrefs.value = null; }
}

/** Saves a change; a shortcut that is refused or taken changes nothing. Resolves an error sentence or null. */
export async function saveQuickPrefs(change: Partial<Pick<QuickPrefs, "shortcut" | "enabled" | "closeOnBlur">>): Promise<string | null> {
  const now = quickPrefs.value;
  if (!inTauri() || !now) return "Only the desktop app has quick entry.";
  try {
    quickPrefs.value = await invoke<QuickPrefs>("quick_set", {
      shortcut: change.shortcut ?? now.shortcut,
      enabled: change.enabled ?? now.enabled,
      closeOnBlur: change.closeOnBlur ?? now.closeOnBlur,
    });
    return null;
  } catch (e) {
    return message(e);
  }
}

/** Shows the quick entry window, as the shortcut does. */
export function openQuickEntry(): void {
  if (inTauri()) void invoke("quick_show");
}

const KEYS: Record<string, string> = {
  Space: "Space", Enter: "Enter", Comma: "Comma", Period: "Period", Slash: "Slash", Backslash: "Backslash", Semicolon: "Semicolon",
  Quote: "Quote", Backquote: "Backquote", Minus: "Minus", Equal: "Equal", BracketLeft: "BracketLeft", BracketRight: "BracketRight",
  ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight",
};
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

/**
 * The shortcut a key press in this window makes, in the shell's written form (`Ctrl+Alt+Space`), by
 * the key's place on the keyboard (so a German or French layout gives the same letter the system
 * registers). Null while only modifiers are held. The shell decides whether it may be one.
 */
export function shortcutFromKey(e: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): string | null {
  if (!e.code || MODIFIER_CODES.test(e.code)) return null;
  const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3)
    : /^Digit\d$/.test(e.code) ? e.code.slice(5)
      : /^F([1-9]|1[0-9]|2[0-4])$/.test(e.code) ? e.code
        : KEYS[e.code] ?? e.code;
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  return [...mods, key].join("+");
}
