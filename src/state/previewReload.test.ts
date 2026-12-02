// @vitest-environment jsdom
// A reload of the page brings the preview back as it was: a file of a chat's folder is asked for
// again (the agent runs on, its file server too), at the size it had. A new start of the app (an
// empty sessionStorage) begins without it.
import { describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined || msg.method === undefined) return;
      asked.push({ method: msg.method, params: msg.params });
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

const URL_NOW = "http://127.0.0.1:50999/abcdefabcdefabcdefabcdefabcdefab/site/index.html";
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c_a", title: "Site", cwd: "/repo", mode: "build", kind: "code", updatedAt: Date.now() }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
  "_localcode/preview/serve": () => ({ kind: "page", name: "index.html", url: URL_NOW }),
});

// What the page kept before it reloaded: a file of the chat's folder, shown as a phone.
sessionStorage.setItem("localcode.preview", JSON.stringify({ source: { kind: "file", chatId: "c_a", path: "/repo/site/index.html" }, size: "phone" }));

const app = await import("./app");
const pv = await import("./preview");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the preview after a reload of the page", () => {
  it("comes back with its file asked for again, at its size, and keeps what changes from then on", async () => {
    pv.installPreview();
    await app.start();
    await tick();
    await tick();
    expect(asked.filter((a) => a.method === "_localcode/preview/serve")).toEqual([
      { method: "_localcode/preview/serve", params: { sessionId: "c_a", path: "/repo/site/index.html" } },
    ]);
    expect(pv.preview.value?.frame).toBe(URL_NOW);
    expect(pv.previewSize.value).toBe("phone");

    // From now on the page keeps what changes, and forgets it once the preview closes.
    pv.goTo("localhost:5173");
    await tick();
    expect(JSON.parse(sessionStorage.getItem("localcode.preview")!)).toEqual({ source: { kind: "address", url: "http://localhost:5173/" }, size: "phone" });
    pv.closePreview();
    expect(sessionStorage.getItem("localcode.preview")).toBeNull();
  });
});
