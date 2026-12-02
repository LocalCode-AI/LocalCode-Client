// @vitest-environment jsdom
// A reload of the page brings the grid and an open overview back as they were; a new start of the
// app (an empty sessionStorage) begins with one chat.
import { describe, expect, it, vi } from "vitest";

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

const chat = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, cwd: "/repo", mode: "build", kind: "code", updatedAt: Date.now(), ...extra });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  // The agent kept working through the reload: c_c still runs.
  "_localcode/chats/list": () => [chat("c_a", "Alpha"), chat("c_b", "Beta"), chat("c_c", "Gamma", { running: true }), chat("c_d", "Delta")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
});

// What the page kept before it reloaded, with a chat that is gone since and a share that is not one.
sessionStorage.setItem("localcode.openChat", "c_b");
sessionStorage.setItem("localcode.overview", "1");
sessionStorage.setItem("localcode.grid", JSON.stringify({
  columns: ["c_c", "c_gone", "c_a", "c_b"], widths: [0.2, 0.3, "x", 0.5], heights: [0.6, 0.4], maximized: "c_b",
}));

const app = await import("./app");
const split = await import("./split");
const ov = await import("./overview");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("after a reload of the page", () => {
  it("brings back the grid, its order, shares and maximized tile, the overview, and what still runs", async () => {
    split.installSplit();
    ov.installOverview();
    await app.start();
    await tick();
    expect(app.activeId.value).toBe("c_b");
    expect(split.columns.value).toEqual(["c_c", "c_a", "c_b"]);
    // A share that is not a number counts as none: even shares then.
    expect(split.widths.value).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(split.heights.value).toEqual([0.6, 0.4]);
    expect(split.maximized.value).toBe("c_b");
    expect(app.page.value).toBe("overview");
    expect(ov.stateNow(app.chats.value.find((c) => c.id === "c_c")!, Date.now())).toBe("running");
    // From now on the page keeps what changes, and forgets what closes.
    split.moveTile("c_b", 0);
    expect(JSON.parse(sessionStorage.getItem("localcode.grid")!).columns).toEqual(["c_b", "c_c", "c_a"]);
    app.page.value = "chat";
    expect(sessionStorage.getItem("localcode.overview")).toBeNull();
    split.closeColumn("c_c");
    split.closeColumn("c_a");
    expect(sessionStorage.getItem("localcode.grid")).toBeNull();
  });

  it("takes back only what is safe: known chats, a full grid at most, shares above 0", () => {
    const known = new Set(["a", "b", "c", "d", "e", "f", "g"]);
    expect(split.readGrid(null, known)).toBeNull();
    expect(split.readGrid("not json", known)).toBeNull();
    expect(split.readGrid(JSON.stringify({ columns: ["a"] }), known)).toBeNull();
    expect(split.readGrid(JSON.stringify({ columns: ["a", "../x", 7, "a"] }), known)).toBeNull();
    const g = split.readGrid(JSON.stringify({ columns: ["a", "b", "c", "d", "e", "f", "g"], widths: [-1, Infinity], heights: [1], maximized: "z" }), known)!;
    expect(g.columns).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(g.widths.every((w) => w === 1 / 6)).toBe(true);
    expect(g.heights).toEqual([]);
    expect(g.maximized).toBeNull();
  });
});
