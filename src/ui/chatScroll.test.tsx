// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Item } from "../state/chat";

const app = await import("../state/app");
const { ChatView } = await import("./ChatView");
const { installChatSwitch } = await import("./chatSwitch");

// jsdom has no layout. Here every turn is 100 px tall, one under the other; the view is 600 px tall
// and scrollTop is clamped to what the content allows, as a browser does.
const TURN = 100, VIEW = 600;
const scrolled = new WeakMap<Element, number>();
const content = (el: Element) => el.querySelectorAll(":scope > .column > .turn").length * TURN;
const saved: Array<[object, string, PropertyDescriptor | undefined]> = [];
const stub = (proto: object, name: string, desc: PropertyDescriptor) => {
  saved.push([proto, name, Object.getOwnPropertyDescriptor(proto, name)]);
  Object.defineProperty(proto, name, { configurable: true, ...desc });
};
beforeAll(() => {
  stub(HTMLElement.prototype, "scrollTop", {
    get(this: Element) { return scrolled.get(this) ?? 0; },
    set(this: Element, v: number) { scrolled.set(this, Math.max(0, Math.min(v, content(this) - VIEW))); },
  });
  stub(HTMLElement.prototype, "scrollHeight", { get(this: Element) { return content(this); } });
  stub(HTMLElement.prototype, "clientHeight", { get() { return VIEW; } });
  stub(Element.prototype, "getBoundingClientRect", {
    value(this: Element) {
      const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top, toJSON() {} });
      if (this.classList.contains("scroll")) return box(0, VIEW);
      if (this.classList.contains("turn")) {
        const scroll = this.closest(".scroll")!;
        return box([...this.parentElement!.children].indexOf(this) * TURN - scroll.scrollTop, TURN);
      }
      return box(0, 0);
    },
  });
  // Web Animations that finish at once: the switch runs, nothing waits.
  stub(Element.prototype, "animate", {
    value: vi.fn(() => ({ cancel() {}, addEventListener() {}, playState: "finished", finished: Promise.resolve(), effect: null }) as unknown as Animation),
  });
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  for (const [proto, name, desc] of saved.reverse()) {
    if (desc) Object.defineProperty(proto, name, desc); else delete (proto as Record<string, unknown>)[name];
  }
});

const chatOf = (n: number): Item[] => Array.from({ length: n }, (_, i) => [
  { type: "user" as const, id: `u${i}`, text: `Question ${i}` },
  { type: "assistant" as const, id: `a${i}`, text: `Answer ${i}`, thought: "" },
]).flat();

describe("coming back to a chat", () => {
  it("lands on the turn that was at the top, for a long chat that is laid out only after the switch", async () => {
    app.page.value = "chat";
    app.chats.value = [
      { id: "long", title: "Long", cwd: "/p/api", mode: "build", updatedAt: 2 },
      { id: "short", title: "Short", cwd: "/p/api", mode: "build", updatedAt: 1 },
    ];
    app.chatState("long").value = { items: chatOf(200), running: false, mode: "build" };
    app.chatState("short").value = { items: chatOf(1), running: false, mode: "build" };
    app.activeId.value = "long";
    const stop = installChatSwitch();
    const root = document.createElement("div");
    root.className = "main";
    document.body.append(root);
    await act(() => { render(<ChatView />, root); });

    // Scroll up to turn 50, 30 px of it above the view.
    const scroll = () => root.querySelector<HTMLElement>(".scroll")!;
    await act(() => { scroll().scrollTop = 50 * TURN + 30; scroll().dispatchEvent(new Event("scroll")); });
    await act(() => { app.activeId.value = "short"; });
    // 400 items: held back until the old transcript has left, then laid out.
    await act(() => { app.activeId.value = "long"; });
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelectorAll(".turn").length).toBe(200);
    const first = [...root.querySelectorAll<HTMLElement>(".turn")].find((t) => t.getBoundingClientRect().bottom > 0)!;
    expect(first.dataset.key).toBe("u50");
    expect(first.getBoundingClientRect().top).toBe(-30);

    stop();
    render(null, root);
    root.remove();
  });
});
