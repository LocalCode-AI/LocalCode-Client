// @vitest-environment jsdom
// Chats side by side in the window: columns with their own header, transcript and composer, the
// focused one marked and the only one that takes the window's keys, and the ways in and out.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
/** Answers the app gave to requests from the agent (permission questions). */
const answers: Array<{ id: number; result: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined) { answers.push({ id: msg.id, result: msg.result }); return; }
      if (msg.id === undefined) return;
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
      });
    },
    onLine: (cb: (l: string) => void) => { lineCb = cb; },
    onStderr: () => {},
    onExit: () => {},
    restart: async () => {},
    flush: async () => {},
  }),
  onAppClosing: () => {},
}));

const chat = (id: string, title: string) => ({ id, title, cwd: "/repo", mode: "build", kind: "code", updatedAt: 1 });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_c", "Gamma"), chat("c_d", "Delta")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m", "n"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const { ChatView } = await import("./ChatView");
const { Sidebar } = await import("./Sidebar");
const drag = await import("./splitDrag");

let root: HTMLDivElement;
let stopSplit: () => void;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  localStorage.clear();
  await app.start();
  stopSplit = split.installSplit();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  split.widths.value = [];
  split.windowWidth.value = 1400;
  ui.sidebarOpen.value = true;
  ui.headerPicker.value = null;
  await app.openChat("c_a");
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const mount = () => act(() => {
  render(<div class="app"><Sidebar /><main class="main"><ChatView /></main></div>, root);
});
const cols = () => [...root.querySelectorAll<HTMLElement>(".split > .split-col")];
const titles = () => cols().map((c) => c.querySelector("h1")?.textContent);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("two chats side by side", () => {
  it("shows each in a column of its own: header, transcript and composer", async () => {
    split.openBeside("c_b");
    await mount();
    expect(titles()).toEqual(["Alpha", "Beta"]);
    for (const c of cols()) {
      expect(c.querySelector(".chat-head")).not.toBeNull();
      expect(c.querySelector(".scroll")).not.toBeNull();
      expect(c.querySelector("textarea")).not.toBeNull();
    }
    expect(cols().map((c) => c.querySelector("textarea")!.getAttribute("aria-label"))).toEqual(["Message in Alpha", "Message in Beta"]);
    expect(root.querySelectorAll(".split-edge[role=separator]").length).toBe(1);
  });

  it("marks the focused column, and a press in another column gives it the focus", async () => {
    split.openBeside("c_b");
    await mount();
    expect(cols().map((c) => c.classList.contains("is-focused"))).toEqual([false, true]);
    await act(() => { cols()[0].querySelector(".scroll")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(app.activeId.value).toBe("c_a");
    expect(cols().map((c) => c.classList.contains("is-focused"))).toEqual([true, false]);
    // The keyboard's focus moving into a column does the same (a press elsewhere left the field).
    await act(() => { (document.activeElement as HTMLElement | null)?.blur?.(); });
    await act(() => { cols()[1].querySelector("textarea")!.focus(); });
    expect(app.activeId.value).toBe("c_b");
  });

  it("closes a column with its close button, back to one chat when one is left", async () => {
    split.openBeside("c_b");
    await mount();
    const close = cols()[1].querySelector<HTMLButtonElement>(".split-close")!;
    expect(close.getAttribute("aria-label")).toBe("Close column: Beta");
    await act(() => { close.click(); });
    expect(root.querySelector(".split")).toBeNull();
    expect(app.activeId.value).toBe("c_a");
    expect(root.querySelector(".chat-head h1")!.textContent).toBe("Alpha");
    // A single chat has no close button.
    expect(root.querySelector(".split-close")).toBeNull();
  });

  it("shows only the focused chat below 1100 px, and the columns again once the window is wider", async () => {
    split.openBeside("c_b");
    await mount();
    await act(() => { split.windowWidth.value = 1000; });
    expect(root.querySelector(".split")).toBeNull();
    expect(root.querySelector(".chat-head h1")!.textContent).toBe("Beta");
    await act(() => { split.windowWidth.value = 1200; });
    expect(titles()).toEqual(["Alpha", "Beta"]);
  });

  it("puts the mark, the sidebar button and the banners into the first column only", async () => {
    ui.sidebarOpen.value = false;
    split.windowWidth.value = 1400;
    split.openBeside("c_b");
    await mount();
    expect(cols().map((c) => !!c.querySelector(".head-brand"))).toEqual([true, false]);
    app.globalError.value = "Something went wrong";
    await settle();
    expect(cols().map((c) => c.querySelectorAll(".banner").length > 0)).toEqual([true, false]);
    app.globalError.value = null;
  });
});

describe("the focused column alone takes the window's input", () => {
  it("puts the caret into the focused column's composer only", async () => {
    split.openBeside("c_b");
    await mount();
    await act(() => { cols()[0].querySelector(".scroll")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await act(() => { (document.activeElement as HTMLElement | null)?.blur?.(); });
    await act(() => { ui.focusComposer.value++; });
    expect(document.activeElement).toBe(cols()[0].querySelector("textarea"));
  });

  it("keeps each column's files with its own composer; new files go to the focused one", async () => {
    await mount();
    const file = (name: string) => ({ type: "resource_link" as const, uri: `file:///repo/${name}`, name });
    await act(() => { ui.addAttachments([file("a.ts")]); });
    await act(() => { split.openBeside("c_b"); });
    await settle();
    const chips = () => cols().map((c) => [...c.querySelectorAll(".chip-name")].map((x) => x.textContent));
    expect(chips()).toEqual([["a.ts"], []]);
    await act(() => { ui.addAttachments([file("b.ts")]); });
    expect(chips()).toEqual([["a.ts"], ["b.ts"]]);
    await act(() => { cols()[0].querySelector(".scroll")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await settle();
    expect(chips()).toEqual([["a.ts"], ["b.ts"]]);
    expect(ui.attachments.value.map((f) => (f as { name: string }).name)).toEqual(["a.ts"]);
    await act(() => { ui.attachments.value = []; ui.keepDraft("c_b", "", []); });
  });

  it("opens /model's picker in the focused column's header only", async () => {
    split.openBeside("c_b");
    await mount();
    await act(() => { ui.headerPicker.value = "model"; });
    expect(cols().map((c) => !!c.querySelector(".chat-head .picker"))).toEqual([false, true]);
  });

  it("answers Escape for the focused chat's question, never for the one beside it, and never takes the focus for it", async () => {
    split.openBeside("c_b");
    await mount();
    const ask = (id: number, sessionId: string) => lineCb(JSON.stringify({
      jsonrpc: "2.0", id, method: "session/request_permission",
      params: {
        sessionId, toolCall: { toolCallId: `t${id}`, title: `Edit ${sessionId}.ts`, kind: "edit" },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }],
      },
    }));
    const field = cols()[1].querySelector("textarea")!;
    await act(() => { field.focus(); });
    await act(async () => { ask(901, "c_a"); ask(902, "c_b"); await new Promise((r) => setTimeout(r, 0)); });
    expect(cols().every((c) => c.querySelector(".permission"))).toBe(true);
    // The question beside the open chat did not pull the caret into its column.
    expect(cols()[0].contains(document.activeElement)).toBe(false);
    await act(() => { (document.activeElement as HTMLElement | null)?.blur?.(); });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(answers.map((a) => a.id)).toEqual([902]);
    expect(answers[0].result.outcome).toEqual({ outcome: "selected", optionId: "deny" });
    expect(app.chatState("c_a").value.permission).toBeDefined();
    expect(app.chatState("c_b").value.permission).toBeUndefined();
    // A click on the other card's button answers its own chat.
    await act(async () => {
      const allow = [...cols()[0].querySelectorAll<HTMLButtonElement>(".permission button")].find((b) => b.textContent?.startsWith("Allow"))!;
      allow.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      allow.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(answers.map((a) => a.id)).toEqual([902, 901]);
    expect(answers[1].result.outcome).toEqual({ outcome: "selected", optionId: "allow" });
    for (const id of ["c_a", "c_b"]) app.chatState(id).value = app.chatState(id).value.permission ? { ...app.chatState(id).value, permission: undefined } : app.chatState(id).value;
  });
});

describe("the sidebar", () => {
  const row = (title: string) => [...root.querySelectorAll<HTMLButtonElement>(".side-row")].find((r) => r.querySelector(".side-row-title")?.textContent === title)!;

  it("opens a chat beside the open one with Ctrl and a click, and marks the row of a column without the focus", async () => {
    await mount();
    await act(() => { row("Beta").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    await settle();
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    expect(row("Alpha").classList.contains("is-beside")).toBe(true);
    expect(row("Beta").classList.contains("is-active")).toBe(true);
    // A plain click opens the chat in the focused column.
    await act(() => { row("Gamma").click(); });
    await settle();
    expect(split.columns.value).toEqual(["c_a", "c_c"]);
  });

  it("offers Open to the side in a row's menu, not for the open chat, not in a narrow window", async () => {
    await mount();
    const items = async (title: string) => {
      await act(() => { row(title).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
      const labels = [...root.querySelectorAll(".row-menu [role=menuitem]")].map((b) => b.textContent);
      await act(() => { document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
      await settle();
      return labels;
    };
    expect(await items("Beta")).toContain("Open to the side");
    expect(await items("Alpha")).not.toContain("Open to the side");
    split.windowWidth.value = 1000;
    expect(await items("Beta")).not.toContain("Open to the side");
    split.windowWidth.value = 1400;
    await act(() => { row("Beta").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
    const open = [...root.querySelectorAll<HTMLButtonElement>(".row-menu [role=menuitem]")].find((b) => b.textContent === "Open to the side")!;
    await act(() => { open.click(); });
    await settle();
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
  });

  it("opens a chat dragged into the view on the side it is let go, and shows where while dragging", async () => {
    await mount();
    const box = (left: number, width: number) => () => ({ left, top: 0, right: left + width, bottom: 800, width, height: 800, x: left, y: 0, toJSON() {} }) as DOMRect;
    root.querySelector<HTMLElement>(".main")!.getBoundingClientRect = box(248, 1000);
    const press = { button: 0, pointerType: "mouse", ctrlKey: false, metaKey: false, shiftKey: false, clientX: 40, clientY: 100 } as PointerEvent;
    drag.pressRow(press, "c_c", "Gamma");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 900, clientY: 300 })); });
    expect(drag.chatDrag.value?.target?.at).toBe(1);
    expect(root.querySelector(".chat-drag")!.textContent).toBe("Gamma");
    expect(root.querySelector(".split-drop-label")!.textContent).toBe("Open to the side");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 400, clientY: 300 })); });
    expect(drag.chatDrag.value?.target?.at).toBe(0);
    await act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 400, clientY: 300 })); });
    await settle();
    expect(drag.chatDrag.value).toBeNull();
    expect(split.columns.value).toEqual(["c_c", "c_a"]);
    expect(app.activeId.value).toBe("c_c");
  });

  it("cancels a drag with Escape, and a short press stays a click", async () => {
    await mount();
    root.querySelector<HTMLElement>(".main")!.getBoundingClientRect = () => ({ left: 248, top: 0, right: 1248, bottom: 800, width: 1000, height: 800, x: 248, y: 0, toJSON() {} }) as DOMRect;
    const press = { button: 0, pointerType: "mouse", ctrlKey: false, metaKey: false, shiftKey: false, clientX: 40, clientY: 100 } as PointerEvent;
    drag.pressRow(press, "c_c", "Gamma");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 900, clientY: 300 })); });
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(drag.chatDrag.value).toBeNull();
    await act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 900, clientY: 300 })); });
    expect(split.columns.value).toEqual([]);
    drag.pressRow(press, "c_c", "Gamma");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 42, clientY: 101 })); });
    await act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 42, clientY: 101 })); });
    expect(drag.chatDrag.value).toBeNull();
    expect(split.columns.value).toEqual([]);
    expect(drag.consumeDragClick("c_c")).toBe(false);
  });

  it("does not drag in a narrow window, or with the right button", async () => {
    await mount();
    split.windowWidth.value = 1000;
    drag.pressRow({ button: 0, pointerType: "mouse", clientX: 0, clientY: 0 } as PointerEvent, "c_c", "Gamma");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 900, clientY: 300 })); });
    expect(drag.chatDrag.value).toBeNull();
    split.windowWidth.value = 1400;
    drag.pressRow({ button: 2, pointerType: "mouse", clientX: 0, clientY: 0 } as PointerEvent, "c_c", "Gamma");
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 900, clientY: 300 })); });
    expect(drag.chatDrag.value).toBeNull();
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: 900, clientY: 300 }));
  });
});

describe("resizing", () => {
  it("moves the edge with the arrow keys, never below the least width, and evens out on a double click", async () => {
    split.openBeside("c_b");
    await mount();
    const split0 = root.querySelector<HTMLElement>(".split")!;
    Object.defineProperty(split0, "clientWidth", { configurable: true, value: 1000 });
    const edge = root.querySelector<HTMLElement>(".split-edge")!;
    expect(edge.getAttribute("aria-valuenow")).toBe("50");
    await act(() => { edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(split.widths.value[0]).toBeCloseTo(0.52);
    expect(root.querySelector(".split-edge")!.getAttribute("aria-valuenow")).toBe("52");
    for (let i = 0; i < 5; i++) await act(() => { root.querySelector(".split-edge")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true })); });
    // 340 px of 1000 is the least a column gets.
    expect(split.widths.value[1]).toBeCloseTo(0.34);
    expect(parseFloat(cols()[0].style.width)).toBeCloseTo(66);
    expect(parseFloat(cols()[1].style.left)).toBeCloseTo(66);
    await act(() => { root.querySelector(".split-edge")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(split.widths.value[0]).toBeCloseTo(0.5);
  });
});

describe("cleanup", () => {
  it("stops following the app once uninstalled", () => {
    stopSplit();
    split.openBeside("c_b");
    app.activeId.value = null;
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    stopSplit = split.installSplit();
  });
});
