// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const app = await import("../state/app");
const ui = await import("../state/ui");
const { Sidebar } = await import("./Sidebar");

const started: Array<{ el: Element; frames: Keyframe[] }> = [];
const realAnimate = Element.prototype.animate;
const realTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
beforeAll(() => {
  // Each row 32 px below the one before it, the first at 40 px.
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("side-row-wrap")) return 0;
      return 40 + [...document.querySelectorAll(".side-row-wrap")].indexOf(this) * 32;
    },
  });
  document.documentElement.style.setProperty("--rise-3", "12px");
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    started.push({ el: this, frames });
    return { cancel() {}, finish() {}, playState: "finished", addEventListener() {} } as unknown as Animation;
  }) as unknown as typeof Element.prototype.animate;
});
afterAll(() => {
  Element.prototype.animate = realAnimate;
  if (realTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", realTop);
});

const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

describe("the sidebar's two areas", () => {
  it("lists only the area's own chats: Code by folder, Chat by date; the switch shows the other area's last chat", async () => {
    app.page.value = "chat";
    ui.setAreaValue("code");
    app.chats.value = [
      { id: "c1", title: "Fix the loader", cwd: "/p/api-server", mode: "build", updatedAt: now - 1000 },
      { id: "q1", title: "What is a closure", cwd: "", mode: "build", kind: "chat", updatedAt: now - 2000 },
      { id: "q2", title: "Pasta for four", cwd: "", mode: "build", kind: "chat", updatedAt: now - 40 * DAY },
    ];
    app.activeId.value = "c1";
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const titles = () => [...root.querySelectorAll(".side-row-title")].map((t) => t.textContent);
    const groups = () => [...root.querySelectorAll(".side-group-name")].map((t) => t.textContent);
    const segment = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".area-switch .segment")].find((b) => b.textContent === name)!;

    expect(segment("Code").getAttribute("aria-checked")).toBe("true");
    expect(titles()).toEqual(["Fix the loader"]);
    expect(groups()).toEqual(["api-server"]);

    started.length = 0;
    await act(() => { segment("Chat").click(); });
    expect(ui.area.value).toBe("chat");
    expect(segment("Chat").getAttribute("aria-checked")).toBe("true");
    expect(titles()).toEqual(["What is a closure", "Pasta for four"]);
    expect(groups()).toEqual(["Today", "Older"]);
    // No quick chat was open in Chat yet.
    expect(app.activeId.value).toBeNull();
    // The Chat list comes down from above (Chat lies above Code); the indicator does not glide over.
    const nav = root.querySelector(".side-list")!;
    expect(started.filter((s) => s.el === nav).map((s) => s.frames[0].transform)).toEqual(["translateY(-12px)"]);
    expect(started.filter((s) => s.el.classList.contains("side-indicator"))).toHaveLength(0);

    await act(() => { root.querySelectorAll<HTMLButtonElement>(".side-row")[1].click(); });
    expect(app.activeId.value).toBe("q2");
    started.length = 0;
    await act(() => { segment("Code").click(); });
    expect(app.activeId.value).toBe("c1");
    // From the second row of Chat to the first of Code: placed, not glided.
    const dot = root.querySelector<HTMLElement>(".side-indicator")!;
    expect(started.filter((s) => s.el === dot)).toHaveLength(0);
    expect(dot.style.transform).toBe("translateY(40px)");
    expect(started.filter((s) => s.el === nav).map((s) => s.frames[0].transform)).toEqual(["translateY(12px)"]);
    await act(() => { segment("Chat").click(); });
    expect(app.activeId.value).toBe("q2");

    render(null, root);
    root.remove();
  });
});

describe("the other area's segment", () => {
  it("shows a chat there that works, and one that waits for an answer before one that works", async () => {
    app.page.value = "chat";
    app.chats.value = [
      { id: "k1", title: "Build it", cwd: "/p/api", mode: "build", updatedAt: now - 10 },
      { id: "k2", title: "Test it", cwd: "/p/api", mode: "build", updatedAt: now - 20 },
      { id: "u1", title: "Quick one", cwd: "", mode: "build", kind: "chat", updatedAt: now - 30 },
    ];
    ui.setAreaValue("chat");
    app.activeId.value = "u1";
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const dotOn = (name: string) => {
      const seg = [...root.querySelectorAll(".area-switch .segment")].find((b) => b.textContent?.startsWith(name))!;
      return seg.querySelector(".dot")?.className ?? null;
    };
    const set = (id: string, patch: Partial<ReturnType<typeof app.chatState>["value"]>) => act(() => {
      app.chatState(id).value = { ...app.chatState(id).value, ...patch };
    });
    expect(dotOn("Code")).toBeNull();

    // A quick chat working in the area on screen shows on its own row, not on a segment.
    await set("u1", { running: true });
    expect(dotOn("Code")).toBeNull();
    expect(dotOn("Chat")).toBeNull();

    await set("k1", { running: true });
    expect(dotOn("Code")).toBe("dot dot-running");
    await set("k2", { running: true, permission: { toolCallId: "t1", options: [] } });
    expect(dotOn("Code")).toBe("dot dot-waiting");
    const seg = [...root.querySelectorAll(".area-switch .segment")].find((b) => b.textContent?.startsWith("Code"))!;
    expect(seg.querySelector(".dot")!.getAttribute("aria-label")).toBe("A chat in Code is waiting for your answer");
    await set("k2", { running: false, permission: undefined });
    expect(dotOn("Code")).toBe("dot dot-running");
    await set("k1", { running: false });
    expect(dotOn("Code")).toBeNull();

    // In Code, the quick chat that still works shows on the Chat segment.
    await act(() => { ui.setAreaValue("code"); });
    expect(dotOn("Chat")).toBe("dot dot-running");
    expect(dotOn("Code")).toBeNull();
    await set("u1", { running: false });

    render(null, root);
    root.remove();
  });
});

describe("searching chats", () => {
  it("says how many chats match in the other area, and goes there on a click", async () => {
    app.page.value = "chat";
    app.chats.value = [
      { id: "k1", title: "Fix the loader", cwd: "/p/api", mode: "build", updatedAt: now - 10 },
      { id: "k2", title: "Loader tests", cwd: "/p/api", mode: "build", updatedAt: now - 20 },
      { id: "u1", title: "What is a closure", cwd: "", mode: "build", kind: "chat", updatedAt: now - 30 },
    ];
    ui.setAreaValue("chat");
    app.activeId.value = null;
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const search = root.querySelector<HTMLInputElement>(".side-search input")!;
    await act(() => { search.value = "loader"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    const elsewhere = root.querySelector<HTMLButtonElement>(".side-elsewhere");
    expect(elsewhere?.textContent).toBe("2 matches in Code");
    expect(root.querySelector(".side-none")?.textContent).toBe('No chats match "loader".');
    await act(() => { elsewhere!.click(); });
    expect(ui.area.value).toBe("code");
    expect([...root.querySelectorAll(".side-row-title")].map((t) => t.textContent)).toEqual(["Fix the loader", "Loader tests"]);
    expect(root.querySelector(".side-elsewhere")).toBeNull();

    await act(() => { search.value = "closure"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".side-elsewhere")?.textContent).toBe("1 match in Chat");

    render(null, root);
    root.remove();
  });
});
