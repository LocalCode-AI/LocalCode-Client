// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The window as the app sees it through @tauri-apps/api/window.
let resized: (() => void) | null = null;
let focusChanged: ((e: { payload: boolean }) => void) | null = null;
let maximized = false;
let focused = true;
const win = {
  isFocused: vi.fn(async () => focused),
  minimize: vi.fn(async () => {}),
  toggleMaximize: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  isMaximized: vi.fn(async () => maximized),
  onResized: vi.fn(async (cb: () => void) => { resized = cb; return () => { resized = null; }; }),
  onFocusChanged: vi.fn(async (cb: (e: { payload: boolean }) => void) => { focusChanged = cb; return () => { focusChanged = null; }; }),
};
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const { App } = await import("../App");
const { installWindowState, markChrome } = await import("./TitleBar");

let root: HTMLDivElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const show = async () => { await act(() => { render(<App />, root); }); await settle(); };
const tauri = window as unknown as { __TAURI_INTERNALS__?: object };
const setPlatform = (p: string) => Object.defineProperty(navigator, "platform", { value: p, configurable: true });

// jsdom lays nothing out; the palette scrolls its list.
Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  ui.sidebarOpen.value = true;
  ui.paletteOpen.value = false;
  app.page.value = "chat";
  app.serverDown.value = false;
  app.booted.value = false;
  setPlatform("Win32");
});
afterEach(() => {
  render(null, root);
  root.remove();
  delete tauri.__TAURI_INTERNALS__;
  document.documentElement.className = "";
  vi.clearAllMocks();
});

describe("the top row", () => {
  it("has the mark, the name, a search button for the palette and the sidebar toggle over the sidebar", async () => {
    await show();
    const top = $(".sidebar .side-top")!;
    expect(top.querySelector(".brand .logo-mark")).not.toBeNull();
    expect(top.querySelector(".brand")!.textContent).toBe("LocalCode");
    const search = top.querySelector<HTMLButtonElement>('button[aria-label="Search"]')!;
    expect(search.title).toMatch(/^Search \(Ctrl\+K\)$/);
    expect(top.querySelector('button[aria-label="Hide sidebar"]')).not.toBeNull();
    await act(() => { search.click(); });
    expect(ui.paletteOpen.value).toBe(true);
  });

  it("collapses to the mark and the toggle when the sidebar is hidden", async () => {
    ui.sidebarOpen.value = false;
    await show();
    expect($(".sidebar")).toBeNull();
    const head = $(".chat-head")!;
    expect(head.querySelector(".head-brand .logo-mark")).not.toBeNull();
    expect(head.querySelector(".head-brand")!.textContent).toBe("");
    expect(head.querySelector('button[aria-label="Show sidebar"]')).not.toBeNull();
    expect(root.querySelector('button[aria-label="Search"]')).toBeNull();
  });

  it("keeps banners out of the row, in a strip right under it", async () => {
    app.serverDown.value = true;
    await show();
    const head = $(".chat-head")!;
    expect(head.querySelector(".banner")).toBeNull();
    expect(head.nextElementSibling?.classList.contains("banners")).toBe(true);
    expect($(".main > .banners")).toBeNull();
  });

  it("does not slide a banner in again when another page opens", async () => {
    await show();
    app.booted.value = true;
    await act(() => { app.serverDown.value = true; });
    expect($(".banner")!.classList.contains("is-static")).toBe(false);
    await act(() => { app.page.value = "settings"; });
    await settle();
    expect($(".settings-page .chat-head + .banners .banner")!.classList.contains("is-static")).toBe(true);
    // Gone and back is news again.
    await act(() => { app.serverDown.value = false; });
    await act(() => { app.serverDown.value = true; });
    expect($(".banner")!.classList.contains("is-static")).toBe(false);
  });

  it("announces a banner when it is new, not again when another page draws it", async () => {
    await show();
    app.booted.value = true;
    await act(() => { app.serverDown.value = true; });
    expect($(".banner")!.getAttribute("role")).toBe("alert");
    await act(() => { app.page.value = "settings"; });
    await settle();
    expect($(".banner")!.hasAttribute("role")).toBe(false);
    await act(() => { app.serverDown.value = false; });
  });

  it("announces a banner that is there from the start too, without animating it in", async () => {
    app.booted.value = false;
    app.serverDown.value = true;
    await show();
    expect($(".banner")!.getAttribute("role")).toBe("alert");
    expect($(".banner")!.classList.contains("is-static")).toBe(true);
    await act(() => { app.serverDown.value = false; });
    app.booted.value = true;
  });

  it("drags only from empty parts, never from a button or a field", async () => {
    for (const open of [true, false]) {
      ui.sidebarOpen.value = open;
      await show();
      const regions = [...root.querySelectorAll<HTMLElement>("[data-tauri-drag-region]")];
      expect(regions.map((r) => r.className)).toEqual(expect.arrayContaining(["chat-head", "brand" + (open ? "" : " head-brand")]));
      if (open) expect(regions.some((r) => r.classList.contains("side-top"))).toBe(true);
      for (const r of regions) {
        expect(r.matches("button, input, textarea, select, label, a, [tabindex]")).toBe(false);
        // A region that reaches into its children has none to click.
        if (r.dataset.tauriDragRegion === "deep") expect(r.querySelector("button, input, textarea, select, label, a, [tabindex]")).toBeNull();
      }
    }
  });

  it("draws no window controls in the dev browser", async () => {
    markChrome();
    await show();
    expect($(".win-controls")).toBeNull();
    expect(document.documentElement.classList.contains("chrome-custom")).toBe(false);
  });
});

describe("in the app window on Windows and Linux", () => {
  const start = async () => {
    tauri.__TAURI_INTERNALS__ = {};
    markChrome();
    await show();
    let stop = () => {};
    await act(async () => { stop = installWindowState(); });
    await settle();
    return stop;
  };
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".win-controls button")];

  it("draws minimize, maximize and close, in that order, each labelled", async () => {
    const stop = await start();
    expect(document.documentElement.classList.contains("chrome-custom")).toBe(true);
    expect(buttons().map((b) => [b.getAttribute("aria-label"), b.title])).toEqual([
      ["Minimize", "Minimize"], ["Maximize", "Maximize"], ["Close", "Close"],
    ]);
    stop();
  });

  it("drives the window: minimize, maximize or restore, close", async () => {
    const stop = await start();
    const [min, max, close] = buttons();
    await act(() => { min.click(); });
    await act(() => { max.click(); });
    await act(() => { close.click(); });
    await settle();
    expect(win.minimize).toHaveBeenCalledTimes(1);
    expect(win.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(win.close).toHaveBeenCalledTimes(1);
    stop();
  });

  it("turns Maximize into Restore while the window is maximized", async () => {
    const stop = await start();
    maximized = true;
    await act(async () => { resized!(); });
    await settle();
    expect(buttons()[1].getAttribute("aria-label")).toBe("Restore");
    expect(buttons()[1].title).toBe("Restore");
    maximized = false;
    await act(async () => { resized!(); });
    await settle();
    expect(buttons()[1].getAttribute("aria-label")).toBe("Maximize");
    stop();
  });

  it("dims the row while the window is in the background", async () => {
    const stop = await start();
    const html = document.documentElement.classList;
    await act(() => { focusChanged!({ payload: false }); });
    expect(html.contains("window-blurred")).toBe(true);
    await act(() => { focusChanged!({ payload: true }); });
    expect(html.contains("window-blurred")).toBe(false);
    stop();
    expect(resized).toBeNull();
    expect(focusChanged).toBeNull();
  });

  it("starts quiet when the window opens in the background", async () => {
    focused = false;
    const stop = await start();
    expect(document.documentElement.classList.contains("window-blurred")).toBe(true);
    focused = true;
    stop();
  });

  it("leaves the controls to macOS there, with room for its lights", async () => {
    setPlatform("MacIntel");
    const stop = await start();
    expect(buttons()).toEqual([]);
    expect(document.documentElement.classList.contains("chrome-mac")).toBe(true);
    expect(document.documentElement.classList.contains("chrome-custom")).toBe(false);
    stop();
  });
});
