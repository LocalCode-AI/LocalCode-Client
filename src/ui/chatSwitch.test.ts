// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const app = await import("../state/app");
const { enterChat, expectAreaSwitch, installChatSwitch, playAreaSwitch, switchPending, wayTo } = await import("./chatSwitch");

const fake = () => ({ cancel: vi.fn(), addEventListener: vi.fn(), playState: "running", currentTime: 0 }) as unknown as Animation;
let stop: () => void = () => {};
const realAnimate = Element.prototype.animate;

beforeEach(() => {
  app.page.value = "chat";
  app.activeId.value = "a";
  document.body.classList.remove("no-motion");
  Element.prototype.animate = vi.fn(fake) as unknown as typeof Element.prototype.animate;
  stop = installChatSwitch();
});
afterEach(() => {
  stop();
  Element.prototype.animate = realAnimate;
  app.activeId.value = null;
});

describe("the chat switch", () => {
  it("waits for the new chat to be on screen, then plays its entrance once", () => {
    app.activeId.value = "b";
    expect(switchPending("b")).toBe(true);
    const scroll = document.createElement("div");
    scroll.className = "scroll switch-wait";
    enterChat("b", scroll);
    expect(switchPending("b")).toBe(false);
    expect(scroll.classList.contains("switch-wait")).toBe(false);
  });

  it("only goes to the newest chat when switched quickly", () => {
    app.activeId.value = "b";
    app.activeId.value = "c";
    expect(switchPending("b")).toBe(false);
    expect(switchPending("c")).toBe(true);
    enterChat("b", null);
    expect(switchPending("c")).toBe(true);
  });

  it("plays nothing with motion off, from another page, or into no chat", () => {
    document.body.classList.add("no-motion");
    app.activeId.value = "b";
    expect(switchPending("b")).toBe(false);
    document.body.classList.remove("no-motion");
    app.page.value = "settings";
    app.activeId.value = "c";
    expect(switchPending("c")).toBe(false);
    app.page.value = "chat";
    app.activeId.value = null;
    app.activeId.value = "d";
    expect(switchPending("d")).toBe(false);
  });

  it("plays nothing where the engine has no Web Animations", () => {
    Element.prototype.animate = undefined as unknown as typeof Element.prototype.animate;
    app.activeId.value = "b";
    expect(switchPending("b")).toBe(false);
  });
});

describe("the way a switch travels", () => {
  it("follows the sidebar's list across its groups: down the list moves the content up, up the list moves it down, a brand-new chat comes from below", () => {
    // Newest first in each folder; folders in the order of their newest chat.
    app.chats.value = [
      { id: "a1", title: "A1", cwd: "/p/a", mode: "build", updatedAt: 900 },
      { id: "b1", title: "B1", cwd: "/p/b", mode: "build", updatedAt: 800 },
      { id: "a2", title: "A2", cwd: "/p/a", mode: "build", updatedAt: 700 },
    ];
    // The list reads a1, a2 (folder a), then b1 (folder b).
    expect(wayTo("a1", "a2", false)).toBe(1);
    expect(wayTo("a2", "b1", false)).toBe(1);
    expect(wayTo("b1", "a1", false)).toBe(-1);
    expect(wayTo("a2", "a1", false)).toBe(-1);
    expect(wayTo("b1", "a1", true)).toBe(1);
    // Not in the list (gone meanwhile): from below.
    expect(wayTo("x", "a1", false)).toBe(1);
  });

  it("goes by the areas between Chat and Code: Code lies below, so to Code the content moves up", () => {
    app.chats.value = [
      { id: "q1", title: "Q1", cwd: "", mode: "build", kind: "chat", updatedAt: 950 },
      { id: "q2", title: "Q2", cwd: "", mode: "build", kind: "chat", updatedAt: 940 },
      // An older agent's chat, with no kind: a code chat.
      { id: "c1", title: "C1", cwd: "/p/a", mode: "build", updatedAt: 990 },
    ];
    expect(wayTo("q1", "c1", false)).toBe(1);
    expect(wayTo("c1", "q2", false)).toBe(-1);
    // Even a brand-new chat comes from its area's side.
    expect(wayTo("c1", "q2", true)).toBe(-1);
    // Within the Chat area, by its own list (by date): q1 above q2.
    expect(wayTo("q2", "q1", false)).toBe(-1);
    expect(wayTo("q1", "q2", false)).toBe(1);
  });
});

describe("the leaving transcript", () => {
  // A transcript on screen (top 100, 600 px tall) with three 300 px turns: the first two are visible.
  const realRect = Element.prototype.getBoundingClientRect;
  const calls: Array<{ el: Element; frames: Keyframe[] }> = [];
  let main: HTMLElement;
  beforeEach(() => {
    calls.length = 0;
    document.documentElement.style.setProperty("--switch-out", "48px");
    Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
      calls.push({ el: this, frames });
      return { ...fake(), playState: "running", finished: new Promise(() => {}), effect: { getComputedTiming: () => ({ progress: 0.5 }) } };
    }) as unknown as typeof Element.prototype.animate;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top, toJSON() {} }) as DOMRect;
      if (this.classList.contains("scroll")) return box(100, 600);
      if (this.classList.contains("turn")) return box(100 + [...this.parentElement!.children].indexOf(this) * 300, 300);
      return box(0, 0);
    };
    main = document.createElement("div");
    main.className = "main";
    main.innerHTML = `<section class="chat"><div class="scroll"><div class="column">${[0, 1, 2].map((i) => `<div class="turn is-live">Turn ${i}</div>`).join("")}</div></div></section>`;
    document.body.append(main);
    // Chats that were there before the switch watcher started (not brand new).
    stop();
    app.chats.value = ["a", "b", "c"].map((id, i) => ({ id, title: id, cwd: "/p", mode: "build", updatedAt: 100 - i }));
    stop = installChatSwitch();
  });
  afterEach(() => {
    main.remove();
    for (const g of document.querySelectorAll(".switch-ghost")) g.remove();
    Element.prototype.getBoundingClientRect = realRect;
  });
  const ghosts = () => document.querySelectorAll(".switch-ghost");
  const lastY = (el: Element) => {
    const f = calls.filter((c) => c.el === el).at(-1)!.frames.at(-1)!;
    return Number(String(f.transform).match(/translateY\((-?[\d.]+)px\)/)![1]);
  };

  it("is a copy of the turns on screen, laid over the transcript, sliding the way the switch travels", () => {
    app.activeId.value = "c";
    const g = ghosts();
    expect(g).toHaveLength(1);
    expect([...g[0].querySelectorAll(".turn")].map((t) => t.textContent)).toEqual(["Turn 0", "Turn 1"]);
    // A copy plays no entrance of its own.
    expect(g[0].querySelector(".is-live")).toBeNull();
    expect(g[0].getAttribute("aria-hidden")).toBe("true");
    // Down the list: up and away.
    expect(lastY(g[0])).toBe(-48);
  });

  it("turns round, as one copy, when the next switch goes the other way before the chat showed", () => {
    app.activeId.value = "c";
    const g = ghosts()[0];
    app.activeId.value = "b";
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0]).toBe(g);
    expect(lastY(g)).toBe(48);
    expect(switchPending("b")).toBe(true);
  });

  it("goes at once when the switch returns to the chat still on screen, and leaves nothing waiting", () => {
    app.activeId.value = "b";
    app.activeId.value = "a";
    expect(ghosts()).toHaveLength(0);
    expect(switchPending("a")).toBe(false);
    expect(switchPending("b")).toBe(false);
  });

  it("plays for an area switch even when the other area has no chat open, and leaves nothing waiting", () => {
    expectAreaSwitch(-1);
    app.activeId.value = null;
    expect(ghosts()).toHaveLength(1);
    // Up into Chat: the content goes down.
    expect(lastY(ghosts()[0])).toBe(48);
    expect(switchPending("a")).toBe(false);
    // The hint is used once: the next switch from no chat plays nothing.
    app.activeId.value = "b";
    expect(switchPending("b")).toBe(false);
  });

  it("goes at once when another page opens", () => {
    app.activeId.value = "b";
    expect(ghosts()).toHaveLength(1);
    app.page.value = "settings";
    expect(ghosts()).toHaveLength(0);
    expect(switchPending("b")).toBe(false);
  });
});

describe("an area switch with no chat open", () => {
  const realRect = Element.prototype.getBoundingClientRect;
  const calls: Array<{ el: Element; frames: Keyframe[] }> = [];
  let main: HTMLElement;
  const emptyView = (word: string) => `<section class="chat"><header class="chat-head"></header><div class="empty"><div class="ghost"><span class="ghost-word">LocalCode</span></div><h2 class="greeting">${word}</h2></div></section>`;
  beforeEach(() => {
    calls.length = 0;
    document.documentElement.style.setProperty("--switch-out", "48px");
    document.documentElement.style.setProperty("--rise-2", "16px");
    Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
      calls.push({ el: this, frames });
      return { ...fake(), playState: "running", finished: new Promise(() => {}), effect: { getComputedTiming: () => ({ progress: 0 }) } };
    }) as unknown as typeof Element.prototype.animate;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 248, right: 1280, width: 1032, x: 248, y: top, toJSON() {} }) as DOMRect;
      if (this.matches(".chat")) return box(0, 800);
      if (this.matches(".empty")) return box(44, 756);
      return box(0, 0);
    };
    main = document.createElement("div");
    main.className = "main";
    main.innerHTML = emptyView("Old");
    document.body.append(main);
    app.activeId.value = null;
  });
  afterEach(() => {
    main.remove();
    for (const g of document.querySelectorAll(".switch-ghost")) g.remove();
    Element.prototype.getBoundingClientRect = realRect;
  });
  const ghosts = () => document.querySelectorAll<HTMLElement>(".switch-ghost");
  const lastY = (el: Element) => Number(String(calls.filter((c) => c.el === el).at(-1)!.frames.at(-1)!.transform).match(/translateY\((-?[\d.]+)px\)/)![1]);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

  it("slides the empty view out the way it travels, and the next one comes in from the other side", async () => {
    playAreaSwitch(1);
    const g = ghosts();
    expect(g).toHaveLength(1);
    // Over the whole view, the copy where the empty view stood (under the header).
    expect(g[0].style.top).toBe("0px");
    expect(g[0].querySelector<HTMLElement>(".empty")!.style.marginTop).toBe("44px");
    expect(g[0].querySelector(".greeting")!.textContent).toBe("Old");
    // To Code: up and away; the new empty view rises from below.
    expect(lastY(g[0])).toBe(-48);
    main.innerHTML = emptyView("New");
    await frame();
    expect(main.querySelector<HTMLElement>(".empty")!.style.getPropertyValue("--reveal-rise")).toBe("16px");
  });

  it("comes in from above going up to Chat", async () => {
    playAreaSwitch(-1);
    expect(lastY(ghosts()[0])).toBe(48);
    main.innerHTML = emptyView("New");
    await frame();
    expect(main.querySelector<HTMLElement>(".empty")!.style.getPropertyValue("--reveal-rise")).toBe("-16px");
  });

  it("lets the empty view leave when the other area has a chat to show", () => {
    expectAreaSwitch(-1);
    app.activeId.value = "b";
    expect(ghosts()).toHaveLength(1);
    expect(lastY(ghosts()[0])).toBe(48);
    expect(switchPending("b")).toBe(true);
  });

  it("plays nothing with motion off or on another page", () => {
    document.body.classList.add("no-motion");
    playAreaSwitch(1);
    expect(ghosts()).toHaveLength(0);
    document.body.classList.remove("no-motion");
    app.page.value = "settings";
    playAreaSwitch(1);
    expect(ghosts()).toHaveLength(0);
    app.page.value = "chat";
  });
});

describe("the composer during a switch", () => {
  let chat: HTMLElement;
  const docked: Keyframe[][] = [];
  beforeEach(() => {
    docked.length = 0;
    document.documentElement.style.setProperty("--switch-dock-from", ".6");
    Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
      if (this.classList.contains("composer-wrap")) docked.push(frames);
      return fake();
    }) as unknown as typeof Element.prototype.animate;
    chat = document.createElement("section");
    chat.className = "chat";
    chat.innerHTML = `<div class="scroll"><div class="column"></div></div><div class="composer-wrap"><textarea></textarea></div>`;
    document.body.append(chat);
  });
  afterEach(() => chat.remove());
  const enter = () => { app.activeId.value = "b"; enterChat("b", chat.querySelector(".scroll")); };

  it("settles dimmed, never out of sight", () => {
    enter();
    expect(docked).toHaveLength(1);
    expect(docked[0][0].opacity).toBe(0.6);
  });

  it("stays put while it has the focus or text", () => {
    chat.querySelector("textarea")!.focus();
    enter();
    expect(docked).toHaveLength(0);
    app.activeId.value = "a";
    chat.querySelector("textarea")!.blur();
    chat.querySelector("textarea")!.value = "half a thought";
    app.activeId.value = "c";
    enterChat("c", chat.querySelector(".scroll"));
    expect(docked).toHaveLength(0);
  });
});
