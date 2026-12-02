import { signal } from "@preact/signals";
import { invoke } from "@tauri-apps/api/core";

// LocalCode in the tray (src-tauri/src/tray.rs): closing the window hides it while the agent keeps
// working, unless "Keep running in the tray when closed" is off. Kept by the shell (tray.json).

/** Null outside the desktop app (a browser in development), where there is no tray. */
export const keepInTray = signal<boolean | null>(null);

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const message = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? e);

export async function loadTray(): Promise<void> {
  if (!inTauri()) return;
  try { keepInTray.value = (await invoke<{ keepRunning: boolean }>("tray_get")).keepRunning; } catch { keepInTray.value = null; }
}

/** Saves the choice; resolves an error sentence or null. */
export async function setKeepInTray(on: boolean): Promise<string | null> {
  if (!inTauri() || keepInTray.value === null) return "Only the desktop app has a tray.";
  try {
    keepInTray.value = (await invoke<{ keepRunning: boolean }>("tray_set", { keepRunning: on })).keepRunning;
    return null;
  } catch (e) {
    return message(e);
  }
}

/** Quits for real, as the tray's "Quit LocalCode" does: running tasks stop and the agent ends. */
export function quitApp(): void {
  if (inTauri()) void invoke("app_quit");
}
