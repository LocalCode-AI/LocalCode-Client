// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const app = await import("../state/app");
const { Sidebar } = await import("./Sidebar");

// jsdom has no layout: each row sits 32 px below the one before it, the first at 40 px; and no Web
// Animations: every animation started is recorded with its keyframes.
const ROW = 32, FIRST = 40;
const started: Array<{ el: Element; frames: Keyframe[] }> = [];
const realAnimate = Element.prototype.animate;
const realTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("side-row-wrap")) return 0;
      return FIRST + [...document.querySelectorAll(".side-row-wrap")].indexOf(this) * ROW;
    },
  });
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    started.push({ el: this, frames });
    return { cancel() {}, finish() {}, playState: "finished", addEventListener() {} } as unknown as Animation;
  }) as unknown as typeof Element.prototype.animate;
});
afterAll(() => {
  Element.prototype.animate = realAnimate;
  if (realTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", realTop);
});

const ty = (t: unknown) => [...String(t ?? "").matchAll(/translateY\((-?[\d.]+)px\)/g)].reduce((s, m) => s + Number(m[1]), 0);

describe("the sidebar's active row", () => {
  it("glides between rows when chats are switched quickly, and rests on the active row with nothing left behind", async () => {
    app.page.value = "chat";
    app.chats.value = ["a", "b", "c", "d"].map((id, i) => ({ id, title: `Chat ${id}`, cwd: "/p/api", mode: "build", updatedAt: 1000 - i }));
    app.activeId.value = "a";
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    for (const id of ["c", "b", "d", "a", "c", "b"]) await act(() => { app.activeId.value = id; });

    const dot = root.querySelector<HTMLElement>(".side-indicator")!;
    const last = FIRST + 3 * ROW;
    // Every frame of every glide is somewhere between the first and the last row, never above the list.
    const glides = started.filter((s) => s.el === dot);
    expect(glides.length).toBeGreaterThan(0);
    for (const g of glides) for (const f of g.frames) {
      expect(ty(f.transform)).toBeGreaterThanOrEqual(FIRST);
      expect(ty(f.transform)).toBeLessThanOrEqual(last);
    }
    // At rest: on the active row, shown; no row keeps a transform, a height or a grow-in.
    const active = root.querySelector(".side-row.is-active")!.closest<HTMLElement>(".side-row-wrap")!;
    expect(dot.classList.contains("is-hidden")).toBe(false);
    expect(ty(dot.style.transform)).toBe(active.offsetTop);
    for (const w of root.querySelectorAll<HTMLElement>(".side-row-wrap")) {
      expect(w.style.transform).toBe("");
      expect(w.style.height).toBe("");
      expect(w.classList.contains("side-row-new")).toBe(false);
    }
    render(null, root);
    root.remove();
  });
});

describe("a glide cut short", () => {
  // Animations that keep running until cancelled, seen (getComputedStyle) where they started.
  type Fake = { frames: Keyframe[]; playState: string; cancel: () => void; effect: { getKeyframes: () => Keyframe[] }; animationName?: string };
  const running = new Map<Element, Fake[]>();
  const fake = (el: Element, frames: Keyframe[], extra: Partial<Fake> = {}): Fake => {
    const a: Fake = { frames, playState: "running", cancel() { a.playState = "idle"; }, effect: { getKeyframes: () => frames }, ...extra };
    running.set(el, [...(running.get(el) ?? []), a]);
    return a;
  };
  const realStyle = window.getComputedStyle;
  const hadMatrix = "DOMMatrixReadOnly" in globalThis;
  beforeAll(() => {
    Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) { return fake(this, frames); }) as unknown as typeof Element.prototype.animate;
    Element.prototype.getAnimations = function (this: Element) { return (running.get(this) ?? []).filter((a) => a.playState === "running") as unknown as Animation[]; };
    window.getComputedStyle = ((el: Element) => {
      const real = realStyle(el);
      const a = (running.get(el) ?? []).find((x) => x.playState === "running" && !x.animationName);
      if (!a) return real;
      return new Proxy(real, { get: (t, p) => (p === "transform" ? a.frames[0].transform : typeof (t as never)[p] === "function" ? (t as never as Record<string | symbol, () => unknown>)[p].bind(t) : (t as never)[p]) });
    }) as typeof window.getComputedStyle;
    if (!hadMatrix) (globalThis as Record<string, unknown>).DOMMatrixReadOnly = class { m42: number; constructor(t: string) { this.m42 = ty(t); } };
  });
  afterAll(() => {
    window.getComputedStyle = realStyle;
    delete (Element.prototype as Partial<Element>).getAnimations;
    if (!hadMatrix) delete (globalThis as Record<string, unknown>).DOMMatrixReadOnly;
  });

  it("starts the next from where the indicator is seen, leaves CSS animations alone, and runs on when nothing changed", async () => {
    app.page.value = "chat";
    app.chats.value = ["a", "b", "c", "d"].map((id, i) => ({ id, title: `Chat ${id}`, cwd: "/p/api", mode: "build", updatedAt: 1000 - i }));
    app.activeId.value = "a";
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const dot = root.querySelector<HTMLElement>(".side-indicator")!;
    // A CSS animation on the indicator (its fade) is not the glide's to stop.
    const fade = fake(dot, [{ opacity: 0 }], { animationName: "fade-in" });

    await act(() => { app.activeId.value = "d"; });
    const first = running.get(dot)!.filter((a) => !a.animationName)[0];
    expect(ty(first.frames[0].transform)).toBe(FIRST);          // from a
    expect(ty(first.frames[1].transform)).toBe(FIRST + 3 * ROW); // to d

    // Another render with the same chat in the same place: the glide runs on.
    await act(() => { app.chats.value = [...app.chats.value]; });
    expect(first.playState).toBe("running");

    // Cut short by a switch to b: it stops, and the next glide starts where it is seen (here, at a).
    await act(() => { app.activeId.value = "b"; });
    expect(first.playState).toBe("idle");
    const second = running.get(dot)!.filter((a) => !a.animationName && a.playState === "running")[0];
    expect(ty(second.frames[0].transform)).toBe(FIRST);
    expect(ty(second.frames[1].transform)).toBe(FIRST + ROW);
    expect(fade.playState).toBe("running");
    expect(ty(dot.style.transform)).toBe(FIRST + ROW);
    render(null, root);
    root.remove();
  });
});
