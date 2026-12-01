// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeAnimation { keyframes: Keyframe[]; onfinish: (() => void) | null; cancel: () => void }
let made: FakeAnimation[];

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  made = [];
  // jsdom has no Web Animations; the intro waits on these to hand over and to end.
  Element.prototype.animate = function (keyframes: Keyframe[]) {
    const a: FakeAnimation = { keyframes, onfinish: null, cancel: () => {} };
    made.push(a);
    return a as unknown as Animation;
  } as typeof Element.prototype.animate;
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
});
afterEach(() => {
  document.documentElement.className = "";
  document.body.className = "";
  vi.unstubAllGlobals();
});

const overlay = () => document.querySelector(".intro");
const root = document.documentElement.classList;

describe("startup intro", () => {
  it("does not play with the animations setting off", async () => {
    document.body.classList.add("no-motion");
    const { playIntro } = await import("./Intro");
    playIntro();
    expect(overlay()).toBeNull();
    expect(root.contains("intro-hold")).toBe(false);
  });

  it("does not play with reduced motion", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { playIntro } = await import("./Intro");
    playIntro();
    expect(overlay()).toBeNull();
  });

  it("holds the app back, hands over, then removes itself", async () => {
    const { playIntro } = await import("./Intro");
    playIntro();
    expect(overlay()).not.toBeNull();
    expect(root.contains("intro-hold")).toBe(true);
    // The hand-over clock is the animation without keyframes; the flight to the sidebar has them.
    const clock = made.find((a) => a.keyframes.length === 0)!;
    const flight = made.find((a) => a.keyframes.length > 0)!;
    clock.onfinish?.();
    expect(root.contains("intro-hold")).toBe(false);
    expect(root.contains("intro-reveal")).toBe(true);
    flight.onfinish?.();
    expect(overlay()).toBeNull();
    expect(root.contains("intro-reveal")).toBe(false);
  });

  it("plays once per launch and any key skips to the end", async () => {
    const { playIntro } = await import("./Intro");
    playIntro();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(overlay()).toBeNull();
    expect(root.contains("intro-hold")).toBe(false);
    playIntro();
    expect(overlay()).toBeNull();
  });

  it("does not play again after a reload of the window", async () => {
    const first = await import("./Intro");
    first.playIntro();
    first.skipIntro();
    // A reload starts the scripts afresh; only the window's session remembers.
    vi.resetModules();
    const reloaded = await import("./Intro");
    reloaded.playIntro();
    expect(overlay()).toBeNull();
    expect(root.contains("intro-hold")).toBe(false);
  });

  it("still plays when the session cannot be read", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const { playIntro, skipIntro } = await import("./Intro");
    playIntro();
    expect(overlay()).not.toBeNull();
    skipIntro();
    vi.restoreAllMocks();
  });

  it("a click skips too, and the agent's setting can stop it midway", async () => {
    const { playIntro, skipIntro } = await import("./Intro");
    playIntro();
    overlay()!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(overlay()).toBeNull();
    vi.resetModules();
    sessionStorage.clear();
    const again = await import("./Intro");
    again.playIntro();
    expect(overlay()).not.toBeNull();
    again.skipIntro();
    expect(overlay()).toBeNull();
    skipIntro();
  });
});

describe("the first start of a new version", () => {
  it("says the version under the name instead of the usual line, while it shows", async () => {
    const { playIntro, introShowing } = await import("./Intro");
    playIntro({ updatedTo: "0.4.0" });
    expect(introShowing.value).toBe(true);
    // The line joins a frame after the name; its words are there from the start.
    expect(document.querySelector(".intro-sub")!.textContent).toBe("Updated to 0.4.0");
  });

  it("keeps its usual line otherwise", async () => {
    const { playIntro } = await import("./Intro");
    playIntro();
    // The newest intro on the page (an earlier test's may still be there).
    expect([...document.querySelectorAll(".intro-sub")].at(-1)!.textContent).toBe("Your code, on your machine.");
  });
});
