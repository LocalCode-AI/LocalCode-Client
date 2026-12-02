// @vitest-environment jsdom
// Chats side by side: which columns show, how they open, close and follow the open chat.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const sent: Array<{ method: string; params: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      sent.push({ method: msg.method, params: msg.params });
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

const chat = (id: string, title: string, kind = "code") => ({ id, title, cwd: kind === "code" ? "/repo" : "", mode: "build", kind, updatedAt: 1 });

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_c", "Gamma"), chat("c_d", "Delta"), chat("q_e", "Quick", "chat")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/chats/delete": () => ({}),
  "session/load": () => ({}),
});

const app = await import("./app");
const ui = await import("./ui");
const split = await import("./split");
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  localStorage.clear();
  await app.start();
  split.installSplit();
});

beforeEach(async () => {
  split.columns.value = [];
  split.widths.value = [];
  split.windowWidth.value = 1400;
  split.windowHeight.value = 900;
  split.heights.value = [];
  split.maximized.value = null;
  ui.sidebarOpen.value = true;
  await app.openChat("c_a");
});

describe("which columns show", () => {
  it("fits one column below 1100 px, then as many of at least 340 px as the room beside the sidebar holds, three at most", () => {
    expect(split.columnsThatFit(1099, true)).toBe(1);
    expect(split.columnsThatFit(1100, true)).toBe(2);
    expect(split.columnsThatFit(1260, true)).toBe(2);
    expect(split.columnsThatFit(1268, true)).toBe(3);
    expect(split.columnsThatFit(1100, false)).toBe(3);
    expect(split.columnsThatFit(4000, false)).toBe(3);
  });

  it("shows all columns that fit, or as many as fit around the focused one, and none for one chat", () => {
    expect(split.shownColumns(["a", "b", "c"], "a", 3)).toEqual(["a", "b", "c"]);
    expect(split.shownColumns(["a", "b", "c"], "a", 2)).toEqual(["a", "b"]);
    expect(split.shownColumns(["a", "b", "c"], "c", 2)).toEqual(["b", "c"]);
    expect(split.shownColumns(["a", "b", "c"], "b", 1)).toEqual([]);
    expect(split.shownColumns(["a"], "a", 3)).toEqual([]);
  });

  it("moves an edge without letting a column get narrower than the least share", () => {
    expect(split.moveEdge([0.5, 0.5], 0, 0.1, 0.3)).toEqual([0.6, 0.4]);
    expect(split.moveEdge([0.5, 0.5], 0, 0.4, 0.3)[1]).toBeCloseTo(0.3);
    expect(split.moveEdge([0.5, 0.5], 0, -0.4, 0.3)[0]).toBeCloseTo(0.3);
    // The edge of the last column has nothing on its right.
    expect(split.moveEdge([0.5, 0.5], 1, 0.1, 0.3)).toEqual([0.5, 0.5]);
    expect(split.normalWidths([2, 2], 2)).toEqual([0.5, 0.5]);
    expect(split.normalWidths([1], 3)).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });
});

describe("opening and closing columns", () => {
  it("opens a chat beside the open one, gives it the focus and loads it", async () => {
    split.openBeside("c_b");
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    expect(app.activeId.value).toBe("c_b");
    expect(split.shown.value).toEqual(["c_a", "c_b"]);
    await tick();
    expect(sent.some((m) => m.method === "session/load" && m.params.sessionId === "c_b")).toBe(true);
  });

  it("puts it where it was dropped, and in a full view in place of a column", () => {
    // One row: three tiles fill the window.
    split.windowHeight.value = 600;
    split.openBeside("c_b", { at: 0 });
    expect(split.columns.value).toEqual(["c_b", "c_a"]);
    split.openBeside("c_c", { at: 1 });
    expect(split.columns.value).toEqual(["c_b", "c_c", "c_a"]);
    split.openBeside("c_d", { at: 2, replace: true });
    expect(split.columns.value).toEqual(["c_b", "c_c", "c_d"]);
    // Full, without a place: it takes the place beside the focused column.
    app.activeId.value = "c_b";
    split.openBeside("c_a");
    expect(split.columns.value).toEqual(["c_b", "c_a", "c_d"]);
  });

  it("only gives the focus to a chat that is a column already, and opens a chat as usual with nothing beside", async () => {
    split.openBeside("c_b");
    split.openBeside("c_a");
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    expect(app.activeId.value).toBe("c_a");
    split.columns.value = [];
    app.activeId.value = null;
    split.openBeside("c_c");
    expect(split.columns.value).toEqual([]);
    expect(app.activeId.value).toBe("c_c");
    // A chat id the app does not know opens nothing.
    split.openBeside("c_nope");
    expect(app.activeId.value).toBe("c_c");
  });

  it("closes a column: the focus goes to the column beside it, and one left is the single view", () => {
    split.openBeside("c_b");
    split.openBeside("c_c");
    expect(split.columns.value).toEqual(["c_a", "c_b", "c_c"]);
    split.closeColumn("c_c");
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    expect(app.activeId.value).toBe("c_b");
    // Closing one without the focus leaves the focus where it is.
    split.closeColumn("c_a");
    expect(split.columns.value).toEqual([]);
    expect(app.activeId.value).toBe("c_b");
  });

  it("says when there is room for a chat beside the open one", () => {
    expect(split.canOpenBeside("c_b")).toBe(true);
    expect(split.canOpenBeside("c_a")).toBe(false);
    split.windowWidth.value = 1000;
    expect(split.canOpenBeside("c_b")).toBe(false);
  });
});

describe("following the rest of the app", () => {
  it("opens a chat picked elsewhere (the sidebar, the palette) in the focused column", async () => {
    split.openBeside("c_b");
    app.activeId.value = "c_a";
    await app.openChat("c_c");
    expect(split.columns.value).toEqual(["c_c", "c_b"]);
    expect(app.activeId.value).toBe("c_c");
  });

  it("goes back to one view when no chat is open (an empty area)", () => {
    split.openBeside("c_b");
    app.activeId.value = null;
    expect(split.columns.value).toEqual([]);
  });

  it("falls back to one chat in a narrow window and brings the columns back when it widens", () => {
    split.openBeside("c_b");
    split.windowWidth.value = 1000;
    expect(split.shown.value).toEqual([]);
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    split.windowWidth.value = 1300;
    expect(split.shown.value).toEqual(["c_a", "c_b"]);
  });

  it("closes the column of a deleted chat and gives the focus to the one beside it", async () => {
    handlers["_localcode/chats/list"] = () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_x", "Doomed")];
    await app.refresh();
    await app.openChat("c_a");
    split.openBeside("c_b");
    split.openBeside("c_x");
    expect(app.activeId.value).toBe("c_x");
    await app.deleteChat("c_x");
    await tick();
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
    expect(app.activeId.value).toBe("c_b");
  });
});

describe("files waiting to go", () => {
  const file = (name: string) => ({ type: "resource_link" as const, uri: `file:///repo/${name}`, name });

  it("stay with their chat when the focus moves between columns", () => {
    ui.takeFiles("c_a");
    ui.attachments.value = [file("a.ts")];
    split.openBeside("c_b");
    expect(ui.attachments.value).toEqual([]);
    expect(ui.draftOf("c_a").files).toEqual([file("a.ts")]);
    ui.attachments.value = [file("b.ts")];
    split.focusColumn("c_a");
    expect(ui.attachments.value).toEqual([file("a.ts")]);
    expect(ui.draftOf("c_b").files).toEqual([file("b.ts")]);
    expect(ui.ownsFiles("c_a")).toBe(true);
  });
});

describe("the grid", () => {
  // An earlier test deleted chats: the full list again.
  beforeAll(async () => {
    handlers["_localcode/chats/list"] = () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_c", "Gamma"), chat("c_d", "Delta"), chat("q_e", "Quick", "chat")];
    await app.refresh();
  });

  it("fits a second row in a window at least two tiles high", () => {
    expect(split.rowsThatFit(679)).toBe(1);
    expect(split.rowsThatFit(680)).toBe(2);
    expect(split.rowsThatFit(4000)).toBe(2);
  });

  it("fills one row while the tiles fit side by side, then two, the upper one taking the odd tile", () => {
    expect(split.gridRows(2, 3)).toEqual([2]);
    expect(split.gridRows(3, 3)).toEqual([3]);
    expect(split.gridRows(3, 2)).toEqual([2, 1]);
    expect(split.gridRows(4, 3)).toEqual([2, 2]);
    expect(split.gridRows(4, 2)).toEqual([2, 2]);
    expect(split.gridRows(5, 3)).toEqual([3, 2]);
    expect(split.gridRows(6, 3)).toEqual([3, 3]);
    expect(split.gridRows(0, 3)).toEqual([]);
  });

  it("holds as many tiles as fit across and down: 3 by 2, 2 by 2, one row in a low window, none in a narrow one", () => {
    expect(split.capacity.value).toBe(6);
    split.windowWidth.value = 1100;
    expect(split.capacity.value).toBe(4);
    split.windowHeight.value = 600;
    expect(split.capacity.value).toBe(2);
    split.windowWidth.value = 1099;
    expect(split.capacity.value).toBe(1);
  });

  it("puts four chats in two rows of two and five in three over two", () => {
    split.openBeside("c_b");
    split.openBeside("c_c");
    expect(split.grid.value).toEqual([["c_a", "c_b", "c_c"]]);
    split.openBeside("c_d");
    expect(split.columns.value).toEqual(["c_a", "c_b", "c_c", "c_d"]);
    expect(split.grid.value).toEqual([["c_a", "c_b"], ["c_c", "c_d"]]);
    split.openBeside("q_e");
    expect(split.grid.value).toEqual([["c_a", "c_b", "c_c"], ["c_d", "q_e"]]);
    // A lower window shows one row, around the focused tile.
    split.windowHeight.value = 600;
    expect(split.grid.value).toEqual([["c_c", "c_d", "q_e"]]);
  });

  it("moves a tile in the reading order, its width with it, and keeps the focus where it is", () => {
    split.openBeside("c_b");
    split.openBeside("c_c");
    split.setWidths([0.5, 0.3, 0.2]);
    app.activeId.value = "c_b";
    split.moveTile("c_c", 0);
    expect(split.columns.value).toEqual(["c_c", "c_a", "c_b"]);
    expect(split.widths.value[0]).toBeCloseTo(0.2);
    expect(split.widths.value[1]).toBeCloseTo(0.5);
    expect(app.activeId.value).toBe("c_b");
    // Past the end is the end; a chat not in the grid moves nothing.
    split.moveTile("c_c", 99);
    expect(split.columns.value).toEqual(["c_a", "c_b", "c_c"]);
    split.moveTile("c_nope", 0);
    expect(split.columns.value).toEqual(["c_a", "c_b", "c_c"]);
  });

  it("sets the rows' shares only for two rows", () => {
    split.setHeights([3, 1]);
    expect(split.heights.value).toEqual([0.75, 0.25]);
    split.setHeights([1]);
    expect(split.heights.value).toEqual([0.75, 0.25]);
  });
});

describe("a tile on its own", () => {
  it("maximizes the focused tile and gives the room back, and does nothing without a grid", () => {
    expect(split.toggleMaximize()).toBe(false);
    split.openBeside("c_b");
    split.openBeside("c_c");
    app.activeId.value = "c_a";
    expect(split.toggleMaximize("c_b")).toBe(true);
    expect(split.maximized.value).toBe("c_b");
    expect(split.maximizedShown.value).toBe("c_b");
    // It takes the focus.
    expect(app.activeId.value).toBe("c_b");
    expect(split.toggleMaximize("c_b")).toBe(true);
    expect(split.maximized.value).toBeNull();
    expect(split.toggleMaximize("c_nope")).toBe(false);
  });

  it("stays maximized with a chat picked elsewhere, and gives the room back for a chat opened beside", async () => {
    split.openBeside("c_b");
    split.toggleMaximize("c_b");
    await app.openChat("c_c");
    expect(split.columns.value).toEqual(["c_a", "c_c"]);
    expect(split.maximized.value).toBe("c_c");
    split.openBeside("c_d");
    expect(split.maximized.value).toBeNull();
    expect(split.columns.value).toEqual(["c_a", "c_c", "c_d"]);
  });

  it("ends when its tile closes, and shows as the single chat in a narrow window until it widens", () => {
    split.openBeside("c_b");
    split.openBeside("c_c");
    split.toggleMaximize("c_c");
    split.windowWidth.value = 1000;
    expect(split.maximizedShown.value).toBeNull();
    expect(split.maximized.value).toBe("c_c");
    split.windowWidth.value = 1400;
    expect(split.maximizedShown.value).toBe("c_c");
    split.closeColumn("c_c");
    expect(split.maximized.value).toBeNull();
  });

  it("lets a tile hidden behind the maximized one open beside again, which shows the grid", () => {
    split.openBeside("c_b");
    split.toggleMaximize("c_b");
    expect(split.canOpenBeside("c_a")).toBe(true);
    split.openBeside("c_a");
    expect(split.maximized.value).toBeNull();
    expect(app.activeId.value).toBe("c_a");
    expect(split.columns.value).toEqual(["c_a", "c_b"]);
  });
});
