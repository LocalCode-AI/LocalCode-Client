import { signal } from "@preact/signals";

// The tour for someone who opens LocalCode for the first time: a few steps that point at the parts
// of the window (Tour.tsx). It shows once, on the very first start; an update never shows it. The
// command palette ("Show the tour") and Settings > Desktop bring it back.

const SEEN_KEY = "localcode.tourSeen";
// The tour preview (LOCALCODE_DEMO_TOUR=1): the shell sets this before any script runs.
const DEMO_MARK = "__LOCALCODE_DEMO_TOUR__";
// Every key this app keeps starts so; one of them means the window was opened before.
const PREFIX = "localcode.";

/** Whether the tour is asked for (first start, the preview, or on request) and not yet on screen. */
export const tourWanted = signal(false);
/** Whether the tour is on screen. */
export const tourOpen = signal(false);
/** The step on screen, from 0 (the welcome). */
export const tourStep = signal(0);
/** On request it starts at once; on the first start it lets the window settle first. */
export const tourAsked = signal(false);

type Store = Pick<Storage, "getItem" | "setItem" | "key" | "length">;

const local = (): Store | null => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** The preview asks for the tour whatever was stored; never without the shell's mark. */
export function tourDemo(): boolean {
  return (globalThis as Record<string, unknown>)[DEMO_MARK] === true;
}

/**
 * Whether this is the window's first start: nothing of this app's is stored yet. Read before the
 * app writes anything (it remembers its version, the motion setting and more as it starts).
 */
export function firstStart(store: Store | null): boolean {
  if (!store) return false;
  try {
    for (let i = 0; i < store.length; i++) {
      if (store.key(i)?.startsWith(PREFIX)) return false;
    }
    return true;
  } catch {
    // Unreadable storage would show the tour on every start; better never.
    return false;
  }
}

function seen(store: Store | null): boolean {
  try { return store?.getItem(SEEN_KEY) === "1"; } catch { return true; }
}

function markSeen(store: Store | null): void {
  try { store?.setItem(SEEN_KEY, "1"); } catch { /* not kept: a later first start would be none anyway */ }
}

/**
 * Decides once, at load, whether this start shows the tour: the first start of the window, or the
 * preview. A window used before (an update, or a version from before the tour) is marked as seen,
 * so the tour never turns up later on its own.
 */
export function initTour(store: Store | null = local(), demo = tourDemo()): void {
  if (demo) { tourWanted.value = true; return; }
  if (seen(store)) return;
  if (firstStart(store)) tourWanted.value = true;
  else markSeen(store);
}

// Where a tour that stepped aside for an update's moment goes on.
let resumeAt: number | null = null;

/** The palette's "Show the tour" and Settings' "Show again": from the welcome, once the way is free. */
export function requestTour(): void {
  if (tourOpen.value) return;
  resumeAt = null;
  tourAsked.value = true;
  tourWanted.value = true;
}

/** Puts the tour on screen. Seen from now on: closing the window halfway does not bring it back. */
export function openTour(store: Store | null = local(), demo = tourDemo()): void {
  tourWanted.value = false;
  tourAsked.value = false;
  tourStep.value = resumeAt ?? 0;
  resumeAt = null;
  tourOpen.value = true;
  if (!demo) markSeen(store);
}

/** An update's moment needs the window (its dialog lies under the tour): the tour steps aside and comes back where it was. */
export function pauseTour(): void {
  if (!tourOpen.value) return;
  resumeAt = tourStep.value;
  tourOpen.value = false;
  tourAsked.value = true;
  tourWanted.value = true;
}

/** Done, Skip or Escape. */
export function closeTour(): void {
  tourOpen.value = false;
}

/** What else may be on screen; the tour waits while any of it is. */
export interface TourWay {
  intro: boolean;
  /** The first connection to the agent is not done yet (the onboarding is not on screen yet). */
  booting: boolean;
  settings: boolean;
  palette: boolean;
  /** The update's announcement, its "Updated to" moment or its farewell. */
  update: boolean;
}

/** Whether the tour may come on now. */
export function tourMayOpen(way: TourWay): boolean {
  return !way.intro && !way.booting && !way.settings && !way.palette && !way.update;
}

// Initialised at load: the decision is taken before the app stores anything of this start.
initTour();
