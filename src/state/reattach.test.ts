// @vitest-environment jsdom
// The page reloads while the agent keeps working (the agent process outlives the page): a chat that
// still runs shows as running at once, the chat that was open opens again, and the turn's end, which
// comes as `_localcode/turn` end (this page never sent its prompt), settles it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: string[] = [];
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined || msg.id === undefined) return;
      asked.push(msg.method);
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

const chat = (id: string, title: string, extra: object = {}) => ({ id, title, cwd: "/repo", mode: "build", kind: "code", updatedAt: 1, ...extra });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [chat("c_run", "Running", { running: true }), chat("c_idle", "Idle")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
  "session/load": () => {
    // A chat loaded while its turn runs: the agent says so before it answers the load.
    lineCb(JSON.stringify({ jsonrpc: "2.0", method: "_localcode/turn", params: { sessionId: "c_run", state: "start" } }));
    return {};
  },
});

const app = await import("./app");
const notify = (method: string, params: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method, params }));

beforeAll(async () => {
  // The page that reloaded had this chat open.
  sessionStorage.setItem("localcode.openChat", "c_run");
  await app.start();
  await vi.waitFor(() => expect(asked).toContain("session/load"));
});
afterAll(() => sessionStorage.clear());

describe("after a reload", () => {
  it("opens the chat that was open again", () => {
    expect(app.activeId.value).toBe("c_run");
  });

  it("shows a chat the agent still works in as running, and an idle one as idle", () => {
    expect(app.chatState("c_run").value.running).toBe(true);
    expect(app.chatState("c_idle").value.running).toBe(false);
  });

  it("settles the turn when its end comes, though this page never sent its prompt", async () => {
    notify("_localcode/turn", { sessionId: "c_run", state: "end" });
    await vi.waitFor(() => expect(app.chatState("c_run").value.running).toBe(false));
  });

  it("remembers the chat that is open for the next reload", async () => {
    await app.openChat("c_idle");
    expect(sessionStorage.getItem("localcode.openChat")).toBe("c_idle");
  });
});
