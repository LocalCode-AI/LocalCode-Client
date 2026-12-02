// @vitest-environment jsdom
// The main window reloads while the quick window's chat still answers (the agent process outlives
// the page): the new page finds the chat in sessionStorage, loads it, and goes on sending the quick
// window its answer, so nothing it showed is lost and the turn's end still reaches it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { QUICK_EVENTS as EV, type QuickInit, type QuickSnapshot } from "../quick/protocol";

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

const notify = (method: string, params: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method, params }));
const update = (u: object) => notify("session/update", { sessionId: "q_live", update: u });

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "q_live", title: "Closures", cwd: "", mode: "build", kind: "chat", updatedAt: 1, running: true }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
  "session/load": () => {
    // The transcript so far, then the turn that still runs.
    update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "What is a closure?" } });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "A closure keeps " } });
    notify("_localcode/turn", { sessionId: "q_live", state: "start" });
    return {};
  },
});

const app = await import("./app");
const quick = await import("./quick");
const got: Array<{ event: string; payload: any }> = [];
const lastState = (): QuickSnapshot | null => [...got].reverse().find((g) => g.event === EV.state)?.payload ?? null;

beforeAll(async () => {
  // The page that reloaded was sending this chat to the quick window.
  sessionStorage.setItem("localcode.quickChat", JSON.stringify({ id: "q_live", place: "Quick chat" }));
  quick.initQuickHost({ on: () => {}, emit: (event, payload) => got.push({ event, payload }) });
  await app.start();
  await vi.waitFor(() => expect(got.some((g) => g.event === EV.init)).toBe(true));
});
afterAll(() => { quick.resetQuickHost(); sessionStorage.clear(); });

describe("after a reload of the main window", () => {
  it("loads the quick window's chat and tells the quick window what it has, still running", () => {
    expect(asked).toContain("session/load");
    const init: QuickInit = got.find((g) => g.event === EV.init)!.payload;
    expect(init.snapshot).toMatchObject({ chatId: "q_live", place: "Quick chat", status: "running", turns: [{ question: "What is a closure?", answer: "A closure keeps " }] });
    // The main window still shows nothing in particular: the quick chat does not open there.
    expect(app.activeId.value).toBeNull();
  });

  it("goes on streaming the answer, and the turn's end reaches the quick window", async () => {
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "its scope." } });
    await vi.waitFor(() => expect(lastState()?.turns[0].answer).toBe("A closure keeps its scope."));
    notify("_localcode/turn", { sessionId: "q_live", state: "end" });
    await vi.waitFor(() => expect(lastState()?.status).toBe("done"));
  });

  it("still remembers the chat for the next reload", () => {
    expect(JSON.parse(sessionStorage.getItem("localcode.quickChat")!)).toEqual({ id: "q_live", place: "Quick chat" });
  });
});
