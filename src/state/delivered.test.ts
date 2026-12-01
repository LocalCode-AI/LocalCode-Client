// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// A scripted agent behind a fake transport: it can push notifications and session updates, ask for
// permissions, and die. Another agent's message arrives framed by `_localcode/turn` start and end.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const exitCbs: Array<(code: number | null, reason?: string) => void> = [];
/** Every message the app sent, in order. */
const sent: any[] = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      sent.push(msg);
      if (msg.id === undefined || msg.method === undefined) return;
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        const reply = h ? { result: (await h(msg.params)) ?? null } : { error: { code: -32601, message: "nope" } };
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }));
      });
    },
    onLine: (cb: (l: string) => void) => { lineCb = cb; },
    onStderr: () => {},
    onExit: (cb: (code: number | null, reason?: string) => void) => { exitCbs.push(cb); },
    restart: async () => {},
    flush: async () => {},
  }),
  onAppClosing: () => {},
}));

let session = 0;
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [{ id: "updateCheck", group: "g", label: "", hint: "", kind: "toggle", value: "off", on: false }] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: [] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/new": () => ({ sessionId: `s${++session}`, modes: { currentModeId: "build", availableModes: [] } }),
});

const app = await import("./app");
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const push = (msg: object) => lineCb(JSON.stringify({ jsonrpc: "2.0", ...msg }));
const turn = (sessionId: string, state: "start" | "end") => push({ method: "_localcode/turn", params: { sessionId, state } });
const update = (sessionId: string, u: object) => push({ method: "session/update", params: { sessionId, update: u } });
const delivered = (sessionId: string, text: string, from = "backend") =>
  update(sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text }, _meta: { localcode: { from } } });
const readStep = (sessionId: string, id = "t1") =>
  update(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title: "Read src/a.ts", kind: "read", status: "in_progress" });

let id: string;
beforeEach(async () => {
  if (!app.agentStatus.value.running) await app.restartAgent();
  id = (await app.newChat("/project"))!;
  sent.length = 0;
});

describe("a turn another agent started in one of your chats", () => {
  it("runs like your own: running from its start, Stop sends session/cancel, and its end settles it", async () => {
    turn(id, "start");
    delivered(id, "Run the tests");
    readStep(id);
    expect(app.chatState(id).value.running).toBe(true);
    // Your message waits, as during your own turn.
    expect(await app.send("me too")).toBe(false);
    expect(sent.some((m) => m.method === "session/prompt")).toBe(false);

    app.cancel();
    expect(sent.filter((m) => m.method === "session/cancel")).toEqual([expect.objectContaining({ params: { sessionId: id } })]);
    // Still running until the agent says the turn is over.
    expect(app.chatState(id).value.running).toBe(true);
    turn(id, "end");
    const s = app.chatState(id).value;
    expect(s.running).toBe(false);
    expect(s.items.find((i) => i.type === "tool")).toMatchObject({ status: "cancelled" });
    expect(s.items[0]).toMatchObject({ type: "user", from: "backend" });
  });

  it("an open question of the turn is answered as cancelled when it ends", async () => {
    turn(id, "start");
    delivered(id, "Edit the config");
    push({ id: 77, method: "session/request_permission", params: { sessionId: id, toolCall: { toolCallId: "t9", title: "Edit a.ts" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] } });
    await flush();
    expect(app.chatState(id).value.permission?.toolCallId).toBe("t9");
    turn(id, "end");
    await flush();
    expect(app.chatState(id).value.permission).toBeUndefined();
    expect(sent.find((m) => m.id === 77)).toEqual({ jsonrpc: "2.0", id: 77, result: { outcome: { outcome: "cancelled" } } });
  });

  it("starting as your own turn ends keeps the chat running until it ends too", async () => {
    let answer!: (r: unknown) => void;
    handlers["session/prompt"] = () => new Promise((r) => { answer = r; });
    const mine = app.send("my question");
    await flush();
    // The agent queued a delivery behind your turn; its start can come before your turn's reply.
    turn(id, "start");
    delivered(id, "Next, from backend");
    answer({ stopReason: "end_turn" });
    await mine;
    expect(app.chatState(id).value.running).toBe(true);
    turn(id, "end");
    expect(app.chatState(id).value.running).toBe(false);
  });

  it("an end without a start, or for another chat, changes nothing", async () => {
    turn(id, "end");
    turn("nobody", "start");
    expect(app.chatState(id).value.running).toBe(false);
  });

  it("is told the agent stopped when the agent dies during it", async () => {
    turn(id, "start");
    delivered(id, "Run the tests");
    for (const cb of exitCbs) cb(1, "The LocalCode agent exited with code 1.");
    const s = app.chatState(id).value;
    expect(s.running).toBe(false);
    expect(s.items.at(-1)).toMatchObject({ type: "notice", text: "The agent stopped. Restart it from the banner.", tone: "error" });
    await app.restartAgent();
    // The new process knows of no such turn: an end from before is nothing.
    id = (await app.newChat("/project"))!;
    turn(id, "end");
    expect(app.chatState(id).value.running).toBe(false);
  });
});
