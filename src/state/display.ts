import { signal } from "@preact/signals";
import { invoke } from "@tauri-apps/api/core";

// How the window draws (src-tauri/src/display.rs). By default the graphics card moves and fades the
// finished layers, so animations stay smooth; text and surfaces are still drawn by the CPU. Off,
// everything is drawn in software: less memory, but motion can stutter on a slower computer.
// The choice applies at the next start.

export interface DisplayState {
  /** The saved choice. */
  gpu: boolean;
  /** What this run uses. */
  running: "hybrid" | "software" | "gpu";
  /** LOCALCODE_GPU decides instead of the setting. */
  forced: boolean;
}

/** Null outside the desktop shell (a browser in development), where there is nothing to choose. */
export const display = signal<DisplayState | null>(null);

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function loadDisplay(): Promise<void> {
  if (!inTauri()) return;
  try {
    display.value = await invoke<DisplayState>("display_get");
    // Drawn in software, the reveals and the chat switch run without blur (motion.css, chatSwitch.ts).
    document.documentElement.classList.toggle("render-software", display.value.running === "software");
  } catch {
    display.value = null;
  }
}

/** Saves the choice for the next start; returns an error sentence or null. */
export async function setGpu(gpu: boolean): Promise<string | null> {
  if (!inTauri() || !display.value) return "Only the desktop app can change this.";
  try {
    await invoke("display_set", { gpu });
    display.value = { ...display.value, gpu };
    return null;
  } catch (e) {
    return String((e as { message?: unknown })?.message ?? e);
  }
}

/** The choice differs from what this run uses: it takes a restart. */
export const needsRestart = (d: DisplayState) => !d.forced && (d.gpu ? d.running === "software" : d.running !== "software");

/** Saves the chats, stops the agent and starts the app again. */
export function restartApp(): void {
  if (inTauri()) void invoke("app_restart");
}
