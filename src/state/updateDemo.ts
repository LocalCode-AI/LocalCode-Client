import { invoke } from "@tauri-apps/api/core";
import type { DownloadEvent, UpdaterApi } from "./update";

// The update preview, to see the whole update without one: a pretend version with notes, a
// download that counts up, a verify, the farewell, a real restart (src-tauri/src/update.rs, which
// installs nothing) and the "Updated" moment after it. Only on when the shell says so: it sets
// window.__LOCALCODE_DEMO_UPDATE__ before any script runs, and only with LOCALCODE_DEMO_UPDATE set.

export type DemoMode = "offer" | "fail" | "updated";

const MARK = "__LOCALCODE_DEMO_UPDATE__";
// In a plain browser (the dev bridge) the restart is a reload; this marks the load after it.
const RELOADED_KEY = "localcode.demoUpdated";
const INTRO_KEY = "localcode.introPlayed";

/** The preview this window runs, or null (always, without the shell's mark). */
export function demoMode(): DemoMode | null {
  const v = (globalThis as Record<string, unknown>)[MARK];
  return v === "offer" || v === "fail" || v === "updated" ? v : null;
}

/** Whether this start is the one a preview restarted into. */
export function demoUpdated(): boolean {
  const mode = demoMode();
  if (mode === "updated") return true;
  if (!mode) return false;
  try {
    if (sessionStorage.getItem(RELOADED_KEY) !== "1") return false;
    sessionStorage.removeItem(RELOADED_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The pretend version: the next minor one ("0.3.0" gives "0.4.0"). */
export function demoVersion(current: string): string {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(current);
  return m ? `${m[1]}.${Number(m[2]) + 1}.0` : "1.0.0";
}

/** Notes as a release writes them: one commit subject per line. */
export const DEMO_NOTES = [
  "- feat: Updates announce themselves in a card with their notes, and install without an installer window",
  "- feat: After an update the app greets you with the new version and what changed",
  "- feat: Plans show as a checklist that ticks itself off while the agent works",
  "- feat: MCP servers and hooks can be managed in Settings",
  "- feat: Permission rules decide which tools may run without asking",
  "- fix: The model picker keeps its place when the list reloads",
  "- fix: Long chat titles no longer push the header buttons out of the window",
  "- fix: Exporting a chat with an emoji in its title works again",
  "- perf: Switching between long chats is smoother on machines without a graphics card",
  "- chore: bump dependencies",
].join("\n");

/** The pretend installer's size, and how it arrives: about four seconds, not quite even. */
const DEMO_BYTES = 41_630_000;
const TICK_MS = 90;
const TICKS = 46;
const VERIFY_MS = 1300;
const INSTALL_MS = 1400;
const FAILED = "The download stopped for a minute, so it was cancelled. Check your connection and try again.";

/** The bytes in after `tick` of TICKS: a gentle start and end around a steady middle, never back. */
export function demoProgress(tick: number): number {
  const t = Math.min(1, Math.max(0, tick / TICKS));
  return Math.round(DEMO_BYTES * (0.6 * t + 0.4 * t * t * (3 - 2 * t)));
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The pretend updater. `fail`: the first download stops half way, the next one goes through. */
export function demoUpdater(mode: DemoMode, current: string): UpdaterApi {
  let failOnce = mode === "fail";
  return {
    demo: true,
    check: async () => ({ state: "available", version: demoVersion(current), current, notes: DEMO_NOTES }),
    download: async (onEvent: (e: DownloadEvent) => void) => {
      for (let tick = 1; tick <= TICKS; tick++) {
        await wait(TICK_MS);
        onEvent({ event: "progress", downloaded: demoProgress(tick), total: DEMO_BYTES });
        if (failOnce && tick === Math.round(TICKS * 0.55)) {
          failOnce = false;
          await wait(VERIFY_MS);
          throw FAILED;
        }
      }
      await wait(VERIFY_MS);
      return { installed: false };
    },
    restart: async () => {
      if ("__TAURI_INTERNALS__" in window) return invoke<void>("update_demo_restart");
      // As long as the shell's pretend install, on the farewell's last frame.
      await wait(INSTALL_MS);
      try {
        sessionStorage.setItem(RELOADED_KEY, "1");
        sessionStorage.removeItem(INTRO_KEY);
      } catch { /* the reload then simply offers it again */ }
      location.reload();
    },
    discard: async () => {},
    onRestartFailed: () => {},
  };
}
