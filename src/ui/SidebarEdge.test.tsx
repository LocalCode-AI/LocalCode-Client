// @vitest-environment jsdom
// The sidebar's edge: drag it, use the keys, double click it; the width is remembered, and letting go
// far to the left closes the sidebar, which comes back at the width it had.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: HTMLDivElement;

/** jsdom has no PointerEvent; a MouseEvent with the fields the edge reads does the same. */
const pointer = (type: string, clientX: number) => {
  const e = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  return e;
};

async function fresh() {
  vi.resetModules();
  const width = await import("../state/sidebarWidth");
  const ui = await import("../state/ui");
  const { SidebarEdge } = await import("./SidebarEdge");
  await act(() => { render(<SidebarEdge />, root); });
  const edge = root.querySelector<HTMLElement>(".side-edge")!;
  return { width, ui, edge };
}

const drag = async (edge: HTMLElement, from: number, to: number) => {
  await act(() => { edge.dispatchEvent(pointer("pointerdown", from)); });
  await act(() => { edge.dispatchEvent(pointer("pointermove", to)); });
  await act(() => { edge.dispatchEvent(pointer("pointerup", to)); });
};

beforeEach(() => {
  localStorage.clear();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
});

describe("sidebar width", () => {
  it("starts at the usual width and keeps any width inside its bounds", async () => {
    const { width } = await fresh();
    expect(width.sidebarWidth.value).toBe(248);
    expect(width.clampSidebar(50)).toBe(width.SIDEBAR_MIN_PX);
    expect(width.clampSidebar(5000)).toBe(width.SIDEBAR_MAX_PX);
    expect(width.clampSidebar(Number.NaN)).toBe(248);
  });

  it("comes back at the width it was left at, and a broken entry falls back to the usual one", async () => {
    localStorage.setItem("localcode.sidebarWidth", "320");
    expect((await fresh()).width.sidebarWidth.value).toBe(320);
    localStorage.setItem("localcode.sidebarWidth", "wide");
    render(null, root);
    expect((await fresh()).width.sidebarWidth.value).toBe(248);
  });
});

describe("sidebar edge", () => {
  it("follows a drag and writes the width down only when it is let go", async () => {
    const { width, edge } = await fresh();
    await act(() => { edge.dispatchEvent(pointer("pointerdown", 248)); });
    await act(() => { edge.dispatchEvent(pointer("pointermove", 310)); });
    expect(width.sidebarWidth.value).toBe(310);
    expect(edge.classList.contains("is-dragging")).toBe(true);
    expect(document.documentElement.classList.contains("is-resizing")).toBe(true);
    expect(localStorage.getItem("localcode.sidebarWidth")).toBeNull();
    await act(() => { edge.dispatchEvent(pointer("pointerup", 310)); });
    expect(localStorage.getItem("localcode.sidebarWidth")).toBe("310");
    expect(edge.classList.contains("is-dragging")).toBe(false);
    expect(document.documentElement.classList.contains("is-resizing")).toBe(false);
  });

  it("stops at its narrowest and widest", async () => {
    const { width, edge } = await fresh();
    await drag(edge, 248, 1200);
    expect(width.sidebarWidth.value).toBe(width.SIDEBAR_MAX_PX);
    await drag(edge, 400, 400 - (width.SIDEBAR_MAX_PX - width.SIDEBAR_MIN_PX) - 20);
    expect(width.sidebarWidth.value).toBe(width.SIDEBAR_MIN_PX);
  });

  it("closes the sidebar when let go far to the left, and keeps the width it had for later", async () => {
    const { width, ui, edge } = await fresh();
    await drag(edge, 248, 300);
    await act(() => { edge.dispatchEvent(pointer("pointerdown", 300)); });
    await act(() => { edge.dispatchEvent(pointer("pointermove", 60)); });
    expect(edge.classList.contains("is-closing")).toBe(true);
    await act(() => { edge.dispatchEvent(pointer("pointerup", 60)); });
    expect(ui.sidebarOpen.value).toBe(false);
    expect(width.sidebarWidth.value).toBe(300);
    expect(localStorage.getItem("localcode.sidebarWidth")).toBe("300");
  });

  it("moves with the arrow keys, bigger steps with Shift, and to its ends with Home and End", async () => {
    const { width, edge } = await fresh();
    const key = (k: string, shiftKey = false) => act(() => { edge.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); });
    await key("ArrowRight");
    expect(width.sidebarWidth.value).toBe(264);
    await key("ArrowLeft", true);
    expect(width.sidebarWidth.value).toBe(200);
    await key("End");
    expect(width.sidebarWidth.value).toBe(width.SIDEBAR_MAX_PX);
    await key("Home");
    expect(width.sidebarWidth.value).toBe(width.SIDEBAR_MIN_PX);
    expect(edge.getAttribute("aria-valuenow")).toBe(String(width.SIDEBAR_MIN_PX));
  });

  it("goes back to the usual width on a double click and forgets the stored one", async () => {
    const { width, edge } = await fresh();
    await drag(edge, 248, 360);
    await act(() => { edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(width.sidebarWidth.value).toBe(248);
    expect(localStorage.getItem("localcode.sidebarWidth")).toBeNull();
  });

  it("is a separator that says what it does", async () => {
    const { edge } = await fresh();
    expect(edge.getAttribute("role")).toBe("separator");
    expect(edge.getAttribute("aria-label")).toBe("Resize sidebar");
    expect(edge.tabIndex).toBe(0);
  });
});
