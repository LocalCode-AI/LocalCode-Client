// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flip } from "./flip";
import { applyMotionPref, Collapse, motionOff, rememberMotion } from "./motion";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  document.body.classList.remove("no-motion");
  vi.restoreAllMocks();
  localStorage.clear();
});

const show = (open: boolean) => act(() => {
  render(<Collapse open={open}><p class="body">Output</p></Collapse>, root);
});
const end = (name: string) => act(() => {
  const ev = new Event("animationend", { bubbles: true }) as AnimationEvent;
  Object.defineProperty(ev, "animationName", { value: name });
  root.querySelector(".collapse")!.dispatchEvent(ev);
});

describe("Collapse", () => {
  it("stays in the page while it plays its closing animation, then leaves", async () => {
    await show(true);
    expect(root.querySelector(".collapse")?.classList.contains("is-leaving")).toBe(false);
    await show(false);
    const box = root.querySelector(".collapse")!;
    expect(box.classList.contains("is-leaving")).toBe(true);
    expect(box.hasAttribute("inert")).toBe(true);
    // The old content is kept for the way out.
    expect(root.querySelector(".body")?.textContent).toBe("Output");
    // An animation of something inside does not count.
    await act(() => { root.querySelector(".body")!.dispatchEvent(new Event("animationend", { bubbles: true })); });
    expect(root.querySelector(".collapse")).not.toBeNull();
    await end("rows-out");
    expect(root.querySelector(".collapse")).toBeNull();
  });

  it("opens again if asked while it is closing", async () => {
    await show(true);
    await show(false);
    await show(true);
    expect(root.querySelector(".collapse")?.classList.contains("is-leaving")).toBe(false);
  });

  it("leaves at once with motion off", async () => {
    document.body.classList.add("no-motion");
    await show(true);
    await show(false);
    expect(root.querySelector(".collapse")).toBeNull();
  });
});

describe("motion setting", () => {
  it("is off with the body class, or with reduced motion", () => {
    expect(motionOff()).toBe(false);
    document.body.classList.add("no-motion");
    expect(motionOff()).toBe(true);
    document.body.classList.remove("no-motion");
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    expect(motionOff()).toBe(true);
    vi.unstubAllGlobals();
  });

  it("remembers the animations setting, so the next start knows it before the agent answers", () => {
    rememberMotion(false);
    applyMotionPref();
    expect(document.body.classList.contains("no-motion")).toBe(true);
    document.body.classList.remove("no-motion");
    rememberMotion(true);
    applyMotionPref();
    expect(document.body.classList.contains("no-motion")).toBe(false);
  });
});

describe("flip", () => {
  const row = (top: number) => {
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetTop", { value: top });
    const animate = vi.fn();
    (el as unknown as { animate: typeof animate }).animate = animate;
    return { el, animate };
  };

  it("slides a moved row from where it was and leaves the others alone", () => {
    const a = row(0), b = row(64);
    const before = new Map([["a", 32], ["b", 64]]);
    const after = flip(new Map([["a", a.el], ["b", b.el]]), before, true);
    expect(after).toEqual(new Map([["a", 0], ["b", 64]]));
    expect(a.animate).toHaveBeenCalledTimes(1);
    expect(a.animate.mock.calls[0][0]).toEqual([{ transform: "translateY(32px)" }, { transform: "none" }]);
    expect(b.animate).not.toHaveBeenCalled();
  });

  it("only measures when asked not to animate, or with motion off", () => {
    const a = row(0);
    flip(new Map([["a", a.el]]), new Map([["a", 32]]), false);
    document.body.classList.add("no-motion");
    flip(new Map([["a", a.el]]), new Map([["a", 32]]), true);
    expect(a.animate).not.toHaveBeenCalled();
  });
});
