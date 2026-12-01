// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatKind } from "../acp/types";

const app = await import("../state/app");
const ui = await import("../state/ui");
const { ChatView } = await import("./ChatView");
const { Composer } = await import("./Composer");

let root: HTMLDivElement;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
});

const show = async (id: string, kind: ChatKind) => {
  app.chats.value = [{ id, title: kind === "chat" ? "Closures" : "Fix the loader", cwd: kind === "chat" ? "" : "C:\\work\\api-server", mode: "build", kind, updatedAt: 1 }];
  ui.setAreaValue(kind);
  app.activeId.value = id;
  await act(() => { render(<ChatView />, root); });
};
const type = (text: string) => act(() => {
  const field = root.querySelector("textarea")!;
  field.value = text;
  field.setSelectionRange(text.length, text.length);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const pickerLabels = () => [...root.querySelectorAll(".picker .picker-label")].map((x) => x.textContent);

describe("a quick chat", () => {
  it("shows the title and the model in its header, with no folder and no mode picker", async () => {
    await show("q1", "chat");
    const head = root.querySelector(".chat-head")!;
    expect(head.querySelector("h1")!.textContent).toBe("Closures");
    expect(head.querySelector(".chat-head-folder")).toBeNull();
    expect(head.querySelector('[title="Mode"]')).toBeNull();
    expect(head.querySelector('[aria-label^="Model:"]')).not.toBeNull();
  });

  it("greets with no project prompts, its composer standing in the middle with it", async () => {
    await show("q2", "chat");
    const section = root.querySelector("section.chat")!;
    expect(section.classList.contains("chat-quick")).toBe(true);
    expect(section.classList.contains("chat-empty")).toBe(true);
    expect(root.querySelector(".greeting")!.textContent).toBe("What can I help with?");
    expect(root.querySelector(".greeting em")!.textContent).toBe("help");
    expect(root.querySelector(".ghost-word")!.textContent).toBe("LocalCode");
    expect(root.querySelector(".example")).toBeNull();
  });

  it("completes no files after @, and lists only its own slash commands after /", async () => {
    vi.useFakeTimers();
    try {
      await show("q3", "chat");
      app.chatCommands.value = new Map([["q3", [{ name: "compact", description: "Summarize the chat" }]]]);
      await type("look at @src");
      await act(async () => { vi.advanceTimersByTime(200); await Promise.resolve(); });
      expect(root.querySelector(".picker")).toBeNull();
      await type("/");
      const labels = pickerLabels();
      expect(labels).toContain("/compact");
      expect(labels).not.toContain("/mode");
      expect(labels).not.toContain("/undo");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a project chat (the control)", () => {
  it("keeps its folder, its mode picker and @ file completion", async () => {
    vi.useFakeTimers();
    try {
      await show("c1", "code");
      const head = root.querySelector(".chat-head")!;
      expect(head.querySelector(".chat-head-folder")!.textContent).toBe("api-server");
      expect(head.querySelector('[title="Mode"]')).not.toBeNull();
      expect(root.querySelector("section.chat")!.classList.contains("chat-quick")).toBe(false);
      await type("look at @src");
      await act(async () => { vi.advanceTimersByTime(200); await Promise.resolve(); });
      expect(root.querySelector(".picker")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the greeting on the first send", () => {
  it("fades out over --dur-2 as a copy where it stood, which is gone afterwards", async () => {
    document.body.classList.remove("no-motion");
    document.documentElement.style.setProperty("--dur-2", "380ms");
    const finished: Array<() => void> = [];
    const calls: Array<{ el: Element; frames: Keyframe[]; o: KeyframeAnimationOptions }> = [];
    const realAnimate = Element.prototype.animate;
    Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[], o: KeyframeAnimationOptions) {
      calls.push({ el: this, frames, o });
      return { cancel() {}, addEventListener(type: string, f: () => void) { if (type === "finish") finished.push(f); } } as unknown as Animation;
    }) as unknown as typeof Element.prototype.animate;
    try {
      await show("q6", "chat");
      await act(() => { app.chatState("q6").value = { items: [{ type: "user", id: "i0", text: "hi" }], running: true, mode: "build" }; });
      expect(root.querySelector(".greeting")).toBeNull();
      const copy = document.querySelector<HTMLElement>(".greeting-out")!;
      expect(copy).not.toBeNull();
      expect(copy.getAttribute("aria-hidden")).toBe("true");
      expect(copy.querySelector(".greeting")!.textContent).toBe("What can I help with?");
      const fade = calls.find((c) => c.el === copy)!;
      expect(fade.frames.at(-1)!.opacity).toBe(0);
      expect(fade.o.duration).toBe(380);
      for (const f of finished) f();
      expect(document.querySelector(".greeting-out")).toBeNull();
    } finally {
      Element.prototype.animate = realAnimate;
      document.body.classList.add("no-motion");
    }
  });

  it("just goes with motion off", async () => {
    await show("q7", "chat");
    await act(() => { app.chatState("q7").value = { items: [{ type: "user", id: "i0", text: "hi" }], running: true, mode: "build" }; });
    expect(document.querySelector(".greeting-out")).toBeNull();
  });
});

describe("the centred composer", () => {
  it("moves down to its dock when the first message goes out, from where it stood", async () => {
    document.body.classList.remove("no-motion");
    const animate = vi.fn(() => ({ cancel() {}, addEventListener() {} }) as unknown as Animation);
    const realAnimate = Element.prototype.animate;
    const realTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
    Element.prototype.animate = animate as unknown as typeof Element.prototype.animate;
    let centred = true;
    // Centred it stands at 300 px, at its dock at 700 px.
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains("composer-wrap") ? (centred ? 300 : 700) : 0; },
    });
    try {
      app.activeId.value = "q4";
      await act(() => { render(<Composer cwd="" kind="chat" centred />, root); });
      centred = false;
      await act(() => { render(<Composer cwd="" kind="chat" centred={false} />, root); });
      const moves = animate.mock.calls.filter((c) => (c as unknown[])[0] && JSON.stringify((c as unknown[])[0]).includes("translateY(-400px)"));
      expect(moves).toHaveLength(1);
      // Another chat switched to has its own entrance: no move.
      animate.mockClear();
      centred = true;
      await act(() => { render(<Composer cwd="" kind="chat" centred />, root); });
      centred = false;
      app.activeId.value = "q5";
      await act(() => { render(<Composer cwd="" kind="chat" centred={false} />, root); });
      expect(animate.mock.calls.filter((c) => JSON.stringify((c as unknown[])[0]).includes("translateY("))).toHaveLength(0);
    } finally {
      Element.prototype.animate = realAnimate;
      if (realTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", realTop);
      document.body.classList.add("no-motion");
    }
  });
});
