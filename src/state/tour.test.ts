import { beforeEach, describe, expect, it } from "vitest";
import {
  closeTour, firstStart, initTour, openTour, requestTour, tourAsked, tourDemo, tourMayOpen, tourOpen, tourStep, tourWanted,
} from "./tour";

/** A Storage stand-in: the tour must decide on what is stored, never on a real profile. */
function store(entries: Record<string, string> = {}) {
  const m = new Map(Object.entries(entries));
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    map: m,
  };
}

const FREE = { intro: false, booting: false, settings: false, palette: false, update: false };

beforeEach(() => {
  tourWanted.value = false;
  tourOpen.value = false;
  tourAsked.value = false;
  tourStep.value = 3;
  delete (globalThis as Record<string, unknown>).__LOCALCODE_DEMO_TOUR__;
});

describe("first start", () => {
  it("counts a window with nothing of LocalCode's stored as the first start", () => {
    expect(firstStart(store())).toBe(true);
    // Other apps' keys on the same origin say nothing about LocalCode.
    expect(firstStart(store({ other: "1" }))).toBe(true);
  });

  it("does not count a window used before", () => {
    expect(firstStart(store({ "localcode.motion": "on" }))).toBe(false);
    expect(firstStart(store({ "localcode.appVersion": "0.3.0" }))).toBe(false);
  });

  it("never counts unreadable storage as a first start, so it cannot show on every start", () => {
    expect(firstStart(null)).toBe(false);
    const broken = { get length(): number { throw new Error("denied"); }, key: () => null, getItem: () => null, setItem: () => {} };
    expect(firstStart(broken)).toBe(false);
  });
});

describe("whether this start shows the tour", () => {
  it("shows on the very first start", () => {
    initTour(store(), false);
    expect(tourWanted.value).toBe(true);
  });

  it("never on a window used before (an update, or a version from before the tour), and remembers that", () => {
    const s = store({ "localcode.appVersion": "0.2.0", "localcode.motion": "on" });
    initTour(s, false);
    expect(tourWanted.value).toBe(false);
    expect(s.map.get("localcode.tourSeen")).toBe("1");
  });

  it("not again once it was shown", () => {
    const s = store();
    initTour(s, false);
    openTour(s, false);
    expect(s.map.get("localcode.tourSeen")).toBe("1");
    tourWanted.value = false;
    initTour(s, false);
    expect(tourWanted.value).toBe(false);
  });

  it("remembers a skip: seen from the moment it opens, closing does not undo that", () => {
    const s = store();
    initTour(s, false);
    openTour(s, false);
    closeTour();
    expect(tourOpen.value).toBe(false);
    initTour(s, false);
    expect(tourWanted.value).toBe(false);
  });

  it("shows in the preview whatever is stored, and the preview stores nothing", () => {
    const s = store({ "localcode.tourSeen": "1", "localcode.motion": "on" });
    initTour(s, true);
    expect(tourWanted.value).toBe(true);
    const fresh = store();
    openTour(fresh, true);
    expect(fresh.map.has("localcode.tourSeen")).toBe(false);
  });

  it("takes the preview only from the shell's exact mark", () => {
    expect(tourDemo()).toBe(false);
    (globalThis as Record<string, unknown>).__LOCALCODE_DEMO_TOUR__ = "true";
    expect(tourDemo()).toBe(false);
    (globalThis as Record<string, unknown>).__LOCALCODE_DEMO_TOUR__ = true;
    expect(tourDemo()).toBe(true);
  });
});

describe("show the tour again", () => {
  it("asks for it from the start (the welcome)", () => {
    requestTour();
    expect(tourWanted.value).toBe(true);
    expect(tourAsked.value).toBe(true);
    openTour(store(), false);
    expect(tourStep.value).toBe(0);
    expect(tourOpen.value).toBe(true);
    expect(tourWanted.value).toBe(false);
  });

  it("does nothing while it is on screen", () => {
    tourOpen.value = true;
    requestTour();
    expect(tourWanted.value).toBe(false);
  });
});

describe("order with the other moments", () => {
  it("comes on only when nothing else holds the window", () => {
    expect(tourMayOpen(FREE)).toBe(true);
    for (const k of Object.keys(FREE) as Array<keyof typeof FREE>) {
      expect(tourMayOpen({ ...FREE, [k]: true }), k).toBe(false);
    }
  });
});
