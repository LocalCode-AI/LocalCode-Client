// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

// A fake transport whose process can be missing, die, or answer; each exit may carry the backend's reason.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const exitCbs: Array<(code: number | null, reason?: string) => void> = [];
let up = false;

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined || !up) return;
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        const reply = h ? { result: (await h(msg.params)) ?? null } : { error: { code: -32601, message: "nope" } };
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }));
      });
    },
    onLine: (cb: (l: string) => void) => { lineCb = cb; },
    onStderr: () => {},
    onExit: (cb: (code: number | null, reason?: string) => void) => { exitCbs.push(cb); },
    restart: async () => { up = true; },
    flush: async () => {},
  }),
  onAppClosing: () => {},
}));

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [{ id: "updateCheck", group: "g", label: "", hint: "", kind: "toggle", value: "off", on: false }] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: [] }),
  "session/new": () => ({ sessionId: "s1", modes: { currentModeId: "build", availableModes: [] } }),
});

const exit = (code: number | null, reason?: string) => { for (const cb of exitCbs) cb(code, reason); };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

const app = await import("./app");

const MISSING = "Could not find the LocalCode agent. Install it with `npm i -g localcode-agent`, or set LOCALCODE_AGENT_JS.";

describe("when the agent is missing or stops", () => {
  it("names the backend's reason, not the RPC's, when the agent is missing at start", async () => {
    const started = app.start();
    exit(null, MISSING);
    // The delivery of initialize fails too, with a reason of its own; the first one stands.
    exit(null, "The LocalCode agent is not running.");
    await started;
    expect(app.agentStatus.value).toEqual({ running: false, error: MISSING });
  });

  it("says the agent stopped when the backend gives no reason", async () => {
    await app.restartAgent();
    expect(app.agentStatus.value.running).toBe(true);
    exit(0);
    expect(app.agentStatus.value).toEqual({ running: false, error: "The agent stopped." });
  });

  it("tells a chat whose turn was running to restart from the banner", async () => {
    await app.restartAgent();
    await app.newChat("/project");
    handlers["session/prompt"] = () => new Promise(() => {}); // the agent dies before it answers
    const sent = app.send("explain this");
    await flush();
    expect(app.chatState("s1").value.running).toBe(true);
    exit(1, "The LocalCode agent exited with code 1.");
    await sent;
    expect(app.agentStatus.value.error).toBe("The LocalCode agent exited with code 1.");
    const notices = app.chatState("s1").value.items.filter((i) => i.type === "notice");
    expect(notices).toEqual([expect.objectContaining({ text: "The agent stopped. Restart it from the banner.", tone: "error" })]);
    expect(app.chatState("s1").value.running).toBe(false);
  });

  it("keeps the reason when a restarted agent dies while connecting", async () => {
    const init = handlers.initialize;
    handlers.initialize = () => new Promise(() => {});
    const restarted = app.restartAgent();
    await flush();
    exit(1, "The LocalCode agent exited with code 1.");
    await restarted;
    handlers.initialize = init;
    expect(app.agentStatus.value).toEqual({ running: false, error: "The LocalCode agent exited with code 1." });
  });

  it("shows the agent as gone when a restarted agent dies after initialize, before the chats load", async () => {
    const list = handlers["_localcode/chats/list"];
    handlers["_localcode/chats/list"] = () => new Promise(() => {}); // the agent dies before it answers
    const restarted = app.restartAgent();
    await vi.waitFor(() => expect(app.agentStatus.value.running).toBe(true));
    exit(1, "The LocalCode agent exited with code 1.");
    await restarted;
    handlers["_localcode/chats/list"] = list;
    expect(app.agentStatus.value).toEqual({ running: false, error: "The LocalCode agent exited with code 1." });
  });

  it("says the agent stopped when a restarted agent ends cleanly while connecting", async () => {
    const list = handlers["_localcode/chats/list"];
    handlers["_localcode/chats/list"] = () => new Promise(() => {});
    const restarted = app.restartAgent();
    await vi.waitFor(() => expect(app.agentStatus.value.running).toBe(true));
    exit(0);
    await restarted;
    handlers["_localcode/chats/list"] = list;
    expect(app.agentStatus.value).toEqual({ running: false, error: "The agent stopped." });
  });

  it("keeps a restarted agent running when only the old process's exit came during the restart", async () => {
    await app.restartAgent();
    expect(app.agentStatus.value).toEqual({ running: true, error: null });
  });
});
