// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The agent is not running here: deleting and exporting are only checked for being asked.
const deleteChat = vi.fn(async (_id: string) => {});
vi.mock("../state/app", async (orig) => ({ ...(await orig<typeof import("../state/app")>()), deleteChat: (id: string) => deleteChat(id) }));
const exportChat = vi.fn(async (_id?: string | null) => {});
vi.mock("./actions", async (orig) => ({ ...(await orig<typeof import("./actions")>()), exportChat: (id?: string | null) => exportChat(id) }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const pins = await import("../state/pins");
const { Sidebar } = await import("./Sidebar");
const { Palette } = await import("./Palette");

const realAnimate = Element.prototype.animate;
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = vi.fn(() => ({ cancel() {}, finish() {}, playState: "finished", addEventListener() {} }) as unknown as Animation) as unknown as typeof Element.prototype.animate;
});
afterAll(() => { Element.prototype.animate = realAnimate; });

const now = Date.now();
let root: HTMLDivElement;

beforeEach(async () => {
  localStorage.clear();
  pins.pinned.value = [];
  deleteChat.mockClear();
  exportChat.mockClear();
  app.page.value = "chat";
  ui.setAreaValue("code");
  app.chats.value = [
    { id: "c1", title: "Fix the loader", cwd: "/p/api-server", mode: "build", updatedAt: now - 1000 },
    { id: "c2", title: "Loader tests", cwd: "/p/api-server", mode: "build", updatedAt: now - 2000 },
    { id: "c3", title: "Release notes", cwd: "/p/site", mode: "build", updatedAt: now - 3000 },
    { id: "q1", title: "What is a closure", cwd: "", mode: "build", kind: "chat", updatedAt: now - 4000 },
  ];
  app.activeId.value = "c1";
  root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<Sidebar />, root); });
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const titles = () => [...root.querySelectorAll(".side-row-title")].map((t) => t.textContent);
const groups = () => [...root.querySelectorAll(".side-group")].map((g) => ({
  name: g.querySelector(".side-group-name")!.textContent,
  chats: [...g.querySelectorAll(".side-row-title")].map((t) => t.textContent),
}));
const more = (title: string) => {
  const row = [...root.querySelectorAll<HTMLElement>(".side-item")].find((r) => r.querySelector(".side-row-title")!.textContent === title)!;
  return row.querySelector<HTMLButtonElement>(".side-more")!;
};
const menu = () => root.querySelector<HTMLElement>(".row-menu");
const items = () => [...menu()!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
const item = (label: string) => items().find((b) => b.textContent === label)!;
const openMenu = async (title: string) => { await act(() => { more(title).click(); }); };
// The menu plays its closing animation, then goes.
const settle = async () => { await act(() => { menu()?.dispatchEvent(new Event("animationend", { bubbles: true })); }); };
const key = async (k: string, el: Element = document.activeElement!) => {
  await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
};

describe("a chat row's more button", () => {
  it("is on every row, labelled with the chat, and opens the row's menu under it", async () => {
    expect(root.querySelectorAll(".side-more")).toHaveLength(3);
    const button = more("Loader tests");
    expect(button.getAttribute("aria-label")).toBe("More for Loader tests");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    // A sibling of the row, never inside it: a button may not hold another.
    expect(button.closest(".side-row")).toBeNull();
    await openMenu("Loader tests");
    expect(menu()).not.toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(items().map((b) => b.textContent)).toEqual(["Pin", "Rename", "Fork", "Export as Markdown", "Copy folder path", "Delete"]);
    expect(menu()!.querySelector("[role=separator]")).not.toBeNull();
    // Focus goes to the first item, so the keyboard can go on from there.
    expect(document.activeElement).toBe(item("Pin"));
  });

  it("right-click opens the same menu at the pointer", async () => {
    const row = more("Release notes").parentElement!.querySelector(".side-row")!;
    await act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 50 })); });
    expect(menu()!.style.left).toBe("30px");
    expect(menu()!.style.top).toBe("50px");
    expect(items()[0].textContent).toBe("Pin");
  });

  it("works with arrow keys, and Escape closes it and gives the focus back to the more button", async () => {
    await openMenu("Fix the loader");
    await key("ArrowDown");
    expect(document.activeElement).toBe(item("Rename"));
    await key("ArrowUp");
    await key("ArrowUp");
    expect(document.activeElement).toBe(item("Delete"));
    await key("Home");
    expect(document.activeElement).toBe(item("Pin"));
    await key("End");
    expect(document.activeElement).toBe(item("Delete"));
    await key("Escape");
    await settle();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more("Fix the loader"));
  });
});

describe("pinning", () => {
  it("moves a chat into Pinned at the top, and unpinning moves it back", async () => {
    await openMenu("Release notes");
    await act(() => { item("Pin").click(); });
    await settle();
    expect(menu()).toBeNull();
    expect(pins.pinned.value).toEqual(["c3"]);
    expect(JSON.parse(localStorage.getItem("localcode.pinned")!)).toEqual(["c3"]);
    expect(groups()).toEqual([
      { name: "Pinned", chats: ["Release notes"] },
      { name: "api-server", chats: ["Fix the loader", "Loader tests"] },
    ]);
    // Not repeated in its folder, and marked.
    expect(titles().filter((t) => t === "Release notes")).toHaveLength(1);
    expect(more("Release notes").parentElement!.querySelector(".side-row-pin")).not.toBeNull();
    expect(more("Loader tests").parentElement!.querySelector(".side-row-pin")).toBeNull();

    await openMenu("Release notes");
    expect(item("Unpin")).toBeDefined();
    await act(() => { item("Unpin").click(); });
    await settle();
    expect(pins.pinned.value).toEqual([]);
    expect(groups().map((g) => g.name)).toEqual(["api-server", "site"]);
    expect(groups()[1].chats).toEqual(["Release notes"]);
  });

  it("shows Pinned in every area with that area's own pinned chats", async () => {
    pins.pin("q1");
    pins.pin("c2");
    await act(() => { ui.setAreaValue("chat"); });
    expect(groups()[0]).toEqual({ name: "Pinned", chats: ["What is a closure"] });
    await act(() => { ui.setAreaValue("code"); });
    expect(groups()[0]).toEqual({ name: "Pinned", chats: ["Loader tests"] });
    await act(() => {
      app.chats.value = [...app.chats.value, { id: "a1", title: "Claude on the api", cwd: "/p/api-server", mode: "build", agent: "claude", updatedAt: now }];
      pins.pin("a1");
      ui.setAreaValue("agents");
    });
    expect(groups()[0]).toEqual({ name: "Pinned", chats: ["Claude on the api"] });
    expect(groups()).toHaveLength(1);
  });

  it("is in the palette for the open chat", async () => {
    const box = document.createElement("div");
    document.body.append(box);
    await act(() => { render(<Palette />, box); });
    const option = (label: string) => [...box.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent?.startsWith(label));
    expect(option("Unpin chat")).toBeUndefined();
    await act(() => { option("Pin chat")!.click(); });
    expect(pins.pinned.value).toEqual(["c1"]);
    expect(groups()[0]).toEqual({ name: "Pinned", chats: ["Fix the loader"] });
    render(null, box);
    await act(() => { render(<Palette />, box); });
    expect(option("Pin chat")).toBeUndefined();
    expect(option("Unpin chat")).toBeDefined();
    render(null, box);
    box.remove();
  });
});

describe("the other actions", () => {
  it("asks before deleting, inside the menu", async () => {
    await openMenu("Loader tests");
    await act(() => { item("Delete").click(); });
    expect(deleteChat).not.toHaveBeenCalled();
    expect(menu()!.textContent).toContain("Delete chat?");
    // The question starts on No, so Enter alone never deletes.
    expect(document.activeElement).toBe(item("No"));
    await act(() => { item("No").click(); });
    expect(deleteChat).not.toHaveBeenCalled();
    expect(item("Delete")).toBeDefined();
    expect(document.activeElement).toBe(item("Delete"));

    await act(() => { item("Delete").click(); });
    await act(() => { item("Yes").click(); });
    expect(deleteChat).toHaveBeenCalledWith("c2");
    await settle();
    expect(menu()).toBeNull();
  });

  it("exports the chat it was opened for, and copies its folder", async () => {
    await openMenu("Release notes");
    await act(() => { item("Export as Markdown").click(); });
    expect(exportChat).toHaveBeenCalledWith("c3");
    await settle();

    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await openMenu("Release notes");
    await act(async () => { item("Copy folder path").click(); });
    expect(writeText).toHaveBeenCalledWith("/p/site");
    await vi.waitFor(() => expect(ui.statusNote.value).toBe("Copied"));
  });

  it("has no folder to copy for a quick chat", async () => {
    await act(() => { ui.setAreaValue("chat"); });
    await openMenu("What is a closure");
    expect(items().map((b) => b.textContent)).toEqual(["Pin", "Rename", "Fork", "Export as Markdown", "Delete"]);
  });

  it("renames in place", async () => {
    await openMenu("Loader tests");
    await act(() => { item("Rename").click(); });
    await settle();
    expect(root.querySelector<HTMLInputElement>(".rename-input")!.value).toBe("Loader tests");
  });
});
