// @vitest-environment jsdom
// Chats in a grid: two rows, edges both ways, a tile alone and back, tiles moved by their title.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined || msg.method === undefined) return;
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
  "_localcode/chats/list": () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_c", "Gamma"), chat("c_d", "Delta"), chat("c_e", "Epsilon")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const keys = await import("../keys");
const { ChatView } = await import("./ChatView");
const { tileDrag } = await import("./Split");
const drag = await import("./splitDrag");

let root: HTMLDivElement;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  localStorage.clear();
  await app.start();
  split.installSplit();
  keys.installShortcuts();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  split.widths.value = [];
  split.heights.value = [];
  split.maximized.value = null;
  split.windowWidth.value = 1400;
  split.windowHeight.value = 900;
  ui.sidebarOpen.value = true;
  await app.openChat("c_a");
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const mount = () => act(() => {
  render(<div class="app"><main class="main"><ChatView /></main></div>, root);
});
const tile = (id: string) => root.querySelector<HTMLElement>(`.split > .split-col[data-chat="${id}"]`)!;
const head = (id: string) => tile(id).querySelector<HTMLElement>(".chat-head")!;
const four = async () => {
  for (const id of ["c_b", "c_c", "c_d"]) split.openBeside(id);
  await mount();
};
/** A box for an element, as the layout would give it (jsdom has none). */
const place = (el: Element, left: number, top: number, width: number, height: number) => {
  (el as HTMLElement).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
};
const dblPress = (el: Element) => {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1, button: 0 }));
  const second = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2, button: 0 });
  el.dispatchEvent(second);
  return second;
};

describe("two rows", () => {
  it("lays four chats out two by two, each tile placed by its shares, with an edge in each row and one between the rows", async () => {
    await four();
    expect(split.grid.value).toEqual([["c_a", "c_b"], ["c_c", "c_d"]]);
    const box = (id: string) => ["left", "top", "width", "height"].map((k) => parseFloat(tile(id).style.getPropertyValue(k)));
    expect(box("c_a")).toEqual([0, 0, 50, 50]);
    expect(box("c_b")).toEqual([50, 0, 50, 50]);
    expect(box("c_c")).toEqual([0, 50, 50, 50]);
    expect(box("c_d")).toEqual([50, 50, 50, 50]);
    expect(root.querySelectorAll(".split-edge[aria-orientation=vertical]").length).toBe(2);
    expect(root.querySelectorAll(".split-row-edge[aria-orientation=horizontal]").length).toBe(1);
    // Only the top row's edge leaves the window's top row alone.
    expect([...root.querySelectorAll(".split-edge")].map((e) => e.classList.contains("is-top"))).toEqual([true, false]);
  });

  it("lets the top row drag the window and the second row not, and keeps the window's buttons' room in the top right tile only", async () => {
    await four();
    for (const id of ["c_a", "c_b"]) expect(head(id).hasAttribute("data-tauri-drag-region"), id).toBe(true);
    for (const id of ["c_c", "c_d"]) {
      expect(head(id).hasAttribute("data-tauri-drag-region"), id).toBe(false);
      expect(head(id).querySelector("[data-tauri-drag-region]"), id).toBeNull();
    }
    expect(["c_a", "c_b", "c_c", "c_d"].map((id) => tile(id).classList.contains("is-top-end"))).toEqual([false, true, false, false]);
    expect(["c_a", "c_b", "c_c", "c_d"].map((id) => tile(id).classList.contains("is-first"))).toEqual([true, false, false, false]);
  });

  it("moves the edge between the rows with the arrow keys, never below the least height, and evens it out on a double click", async () => {
    await four();
    const grid = root.querySelector<HTMLElement>(".split")!;
    Object.defineProperty(grid, "clientHeight", { configurable: true, value: 1000 });
    const edge = () => root.querySelector<HTMLElement>(".split-row-edge")!;
    expect(edge().getAttribute("aria-valuenow")).toBe("50");
    await act(() => { edge().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(split.heights.value[0]).toBeCloseTo(0.52);
    expect(parseFloat(tile("c_c").style.top)).toBeCloseTo(52);
    for (let i = 0; i < 5; i++) await act(() => { edge().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true })); });
    // 340 px of 1000 is the least a row gets.
    expect(split.heights.value[1]).toBeCloseTo(0.34);
    await act(() => { edge().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(split.heights.value).toEqual([0.5, 0.5]);
  });

  it("moves an edge of the second row without touching the first row's shares", async () => {
    await four();
    Object.defineProperty(root.querySelector(".split")!, "clientWidth", { configurable: true, value: 1000 });
    const lower = root.querySelectorAll<HTMLElement>(".split-edge")[1];
    await act(() => { lower.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(parseFloat(tile("c_c").style.width)).toBeCloseTo(52);
    expect(parseFloat(tile("c_a").style.width)).toBeCloseTo(50);
  });

  it("shows one row in a low window, and the second row again once there is room", async () => {
    await four();
    await act(() => { split.windowHeight.value = 600; });
    expect(root.querySelectorAll(".split > .split-col").length).toBe(3);
    expect(root.querySelector(".split-row-edge")).toBeNull();
    await act(() => { split.windowHeight.value = 900; });
    expect(root.querySelectorAll(".split > .split-col").length).toBe(4);
  });
});

describe("a tile on its own", () => {
  it("fills the grid with a double click on its header, not the window, and gives the room back with another", async () => {
    await four();
    // What the window's drag region (Tauri) hears on the page: never the tile's double click.
    const windowHeard: number[] = [];
    const tauri = (e: MouseEvent) => windowHeard.push(e.detail);
    document.addEventListener("mousedown", tauri);
    try {
      await act(() => { dblPress(head("c_c")); });
      expect(split.maximized.value).toBe("c_c");
      expect(app.activeId.value).toBe("c_c");
      expect(windowHeard).toEqual([1]);
      expect(root.querySelector(".split")!.classList.contains("is-maximized")).toBe(true);
      expect(["c_a", "c_b", "c_d"].every((id) => tile(id).classList.contains("is-away") && tile(id).hasAttribute("inert"))).toBe(true);
      expect(["left", "top", "width", "height"].map((k) => tile("c_c").style.getPropertyValue(k))).toEqual(["0%", "0%", "100%", "100%"]);
      // Alone, it is the window's top row, with its mark, banners and drag region.
      expect(head("c_c").hasAttribute("data-tauri-drag-region")).toBe(true);
      expect(tile("c_c").classList.contains("is-first")).toBe(true);
      expect(root.querySelector(".split-edge, .split-row-edge")).toBeNull();
      await act(() => { dblPress(head("c_c")); });
      expect(split.maximized.value).toBeNull();
      expect(root.querySelectorAll(".split-col.is-away").length).toBe(0);
    } finally {
      document.removeEventListener("mousedown", tauri);
    }
  });

  it("keeps the title's double click for renaming and a button's for itself", async () => {
    await four();
    await act(() => { dblPress(head("c_b").querySelector("h1")!); });
    expect(split.maximized.value).toBeNull();
    await act(() => { dblPress(head("c_b").querySelector(".split-close")!); });
    expect(split.maximized.value).toBeNull();
  });

  it("maximizes and restores with the header's button and with Ctrl+Shift+M, which says so without a grid", async () => {
    await four();
    const button = () => head("c_d").querySelector<HTMLButtonElement>(".split-max")!;
    expect(button().getAttribute("aria-label")).toBe("Maximize: Delta");
    await act(() => { button().click(); });
    expect(split.maximized.value).toBe("c_d");
    expect(button().getAttribute("aria-label")).toBe("Restore the grid: Delta");
    const press = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); };
    await act(press);
    expect(split.maximized.value).toBeNull();
    await act(press);
    expect(split.maximized.value).toBe("c_d");
    split.columns.value = [];
    await act(press);
    expect(ui.statusNote.value).toBe("Open a chat beside this one first");
  });
});

describe("moving a tile", () => {
  it("moves a tile by its title to another tile's place; the tiles keep their place in the page", async () => {
    await four();
    const grid = root.querySelector(".split")!;
    place(tile("c_a"), 0, 0, 500, 400);
    place(tile("c_b"), 500, 0, 500, 400);
    place(tile("c_c"), 0, 400, 500, 400);
    place(tile("c_d"), 500, 400, 500, 400);
    const before = [...grid.children];
    const title = head("c_a").querySelector("h1")!;
    await act(() => { title.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 40, clientY: 20, pointerType: "mouse" })); });
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 42, clientY: 21 })); });
    expect(tileDrag.value).toBeNull();
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 700, clientY: 600 })); });
    expect(tileDrag.value?.target?.at).toBe(3);
    expect(root.querySelector(".split-drop-label")!.textContent).toBe("Move here");
    expect(root.querySelector(".chat-drag")!.textContent).toBe("Alpha");
    // Over itself it goes nowhere.
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 100, clientY: 100 })); });
    expect(tileDrag.value?.target).toBeNull();
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 700, clientY: 600 })); });
    await act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 700, clientY: 600 })); });
    expect(tileDrag.value).toBeNull();
    expect(split.columns.value).toEqual(["c_b", "c_c", "c_d", "c_a"]);
    expect(split.grid.value).toEqual([["c_b", "c_c"], ["c_d", "c_a"]]);
    // The same elements, in the same order: nothing was taken out of the page (scroll, stream, focus stay).
    expect([...grid.children].filter((c) => c.classList.contains("split-col"))).toEqual(before.filter((c) => c.classList.contains("split-col")));
    expect(parseFloat(tile("c_a").style.left)).toBe(50);
    expect(parseFloat(tile("c_a").style.top)).toBe(50);
  });

  it("cancels a move with Escape and never moves while a tile fills the grid", async () => {
    await four();
    place(tile("c_a"), 0, 0, 500, 400);
    place(tile("c_b"), 500, 0, 500, 400);
    const title = head("c_a").querySelector("h1")!;
    await act(() => { title.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 40, clientY: 20, pointerType: "mouse" })); });
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 700, clientY: 100 })); });
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(tileDrag.value).toBeNull();
    await act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 700, clientY: 100 })); });
    expect(split.columns.value).toEqual(["c_a", "c_b", "c_c", "c_d"]);
    await act(() => { split.toggleMaximize("c_a"); });
    await act(() => { head("c_a").querySelector("h1")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 40, clientY: 20, pointerType: "mouse" })); });
    await act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 700, clientY: 100 })); });
    expect(tileDrag.value).toBeNull();
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: 700, clientY: 100 }));
  });
});

describe("a chat dragged in from the sidebar", () => {
  it("lands in the tile under the pointer, across and down, and in a full grid takes its place", async () => {
    await four();
    root.querySelector<HTMLElement>(".main")!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect;
    place(tile("c_a"), 0, 0, 500, 400);
    place(tile("c_b"), 500, 0, 500, 400);
    place(tile("c_c"), 0, 400, 500, 400);
    place(tile("c_d"), 500, 400, 500, 400);
    // Room for two more: beside the tile under the pointer, on its side.
    expect(drag.dropTargetAt("c_e", 900, 600)).toMatchObject({ at: 4, replace: false });
    expect(drag.dropTargetAt("c_e", 100, 600)).toMatchObject({ at: 2, replace: false });
    // A window with room for four: the tile under the pointer gives up its place.
    split.windowWidth.value = 1100;
    expect(drag.dropTargetAt("c_e", 900, 600)).toMatchObject({ at: 3, replace: true });
    expect(drag.dropTargetAt("c_b", 900, 600)).toBeNull();
  });
});
