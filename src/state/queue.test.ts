// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// A scripted agent behind a fake transport, as in delivered.test.ts. session/prompt answers only
// when the test says so, like a turn that runs until it ends.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const sent: any[] = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      sent.push(msg);
      if (msg.id === undefined || msg.method === undefined) return;
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        try {
          const reply = h ? { result: (await h(msg.params)) ?? null } : { error: { code: -32601, message: "nope" } };
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }));
        } catch (e: any) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32602, message: e.message } }));
        }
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

let session = 0;
/** Prompts the agent has not answered yet, oldest first. */
const prompts: Array<{ text: string; end: (stopReason?: string) => void }> = [];
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [{ id: "updateCheck", group: "g", label: "", hint: "", kind: "toggle", value: "off", on: false }] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: [] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/new": () => ({ sessionId: `s${++session}`, modes: { currentModeId: "build", availableModes: [] } }),
  "session/prompt": (p: any) => new Promise((resolve) => {
    prompts.push({ text: p.prompt[0].text, end: (stopReason = "end_turn") => resolve({ stopReason }) });
  }),
});

const app = await import("./app");
const queue = await import("./queue");
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const push = (msg: object) => lineCb(JSON.stringify({ jsonrpc: "2.0", ...msg }));
const turn = (sessionId: string, state: "start" | "end") => push({ method: "_localcode/turn", params: { sessionId, state } });
const announce = (sessionId: string, paused: boolean, items: object[]) => push({ method: "_localcode/queue", params: { sessionId, paused, items } });
const echo = (sessionId: string, text: string, meta: object) =>
  push({ method: "session/update", params: { sessionId, update: { sessionUpdate: "user_message_chunk", content: { type: "text", text }, _meta: { localcode: meta } } } });

let id: string;
beforeEach(async () => {
  if (!app.agentStatus.value.running) await app.restartAgent();
  id = (await app.newChat("/project"))!;
  sent.length = 0;
  prompts.length = 0;
  delete handlers["_localcode/steer"];
});

describe("messages while a LocalCode chat works", () => {
  it("a message sent during a turn waits in the agent's queue and runs as its own turn, the chat running throughout", async () => {
    void app.send("first");
    await flush();
    expect(app.chatState(id).value.running).toBe(true);
    let started = false;
    const second = app.queueSend(id, "second", [], () => { started = true; });
    await flush();
    expect(started).toBe(true);
    expect(prompts.map((p) => p.text)).toEqual(["first", "second"]);
    // Not in the chat yet: it shows waiting (QueueBar) until it starts.
    expect(app.chatState(id).value.items.filter((i) => i.type === "user").map((i) => (i as { text: string }).text)).toEqual(["first"]);
    announce(id, false, [{ id: "q2", text: "second", kind: "prompt" }]);
    expect(queue.queueOf(id).items).toEqual([{ id: "q2", text: "second", kind: "prompt" }]);

    // The first turn ends; the queued one starts at once (the agent says so before answering the first).
    announce(id, false, []);
    turn(id, "start");
    echo(id, "second", { queued: true });
    prompts[0].end();
    await flush();
    expect(app.chatState(id).value.running).toBe(true);
    expect(app.chatState(id).value.items.filter((i) => i.type === "user").map((i) => (i as { text: string }).text)).toEqual(["first", "second"]);
    expect(queue.queueOf(id).items).toEqual([]);

    turn(id, "end");
    prompts[1].end();
    expect(await second).toBe(true);
    expect(app.chatState(id).value.running).toBe(false);
  });

  it("a stop leaves the queue paused: the chat stops running, and Resume starts the waiting turn", async () => {
    void app.send("first");
    await flush();
    void app.queueSend(id, "waiting");
    await flush();
    announce(id, false, [{ id: "q2", text: "waiting", kind: "prompt" }]);
    app.cancel();
    announce(id, true, [{ id: "q2", text: "waiting", kind: "prompt" }]);
    prompts[0].end("cancelled");
    await flush();
    expect(app.chatState(id).value.running).toBe(false);
    expect(queue.queueOf(id)).toEqual({ paused: true, items: [{ id: "q2", text: "waiting", kind: "prompt" }] });

    handlers["_localcode/queue/resume"] = () => ({ sessionId: id, paused: false, items: [] });
    expect(await queue.resumeQueue(id)).toBeNull();
    expect(sent.find((m) => m.method === "_localcode/queue/resume")?.params).toEqual({ sessionId: id });
    expect(queue.queueOf(id).items).toEqual([]);
    turn(id, "start");
    expect(app.chatState(id).value.running).toBe(true);
  });

  it("removes and edits a waiting message through the agent, and says why when it cannot", async () => {
    announce(id, false, [{ id: "q1", text: "typo", kind: "prompt" }, { id: "q2", text: "drop me", kind: "prompt" }]);
    handlers["_localcode/queue/edit"] = (p: any) => ({ paused: false, items: [{ id: "q1", text: p.text, kind: "prompt" }, { id: "q2", text: "drop me", kind: "prompt" }] });
    handlers["_localcode/queue/remove"] = (p: any) => {
      if (p.id !== "q2") throw { code: -32602, message: "That message is not waiting any more." };
      return { paused: false, items: [{ id: "q1", text: "fixed", kind: "prompt" }] };
    };
    expect(await queue.editQueued(id, "q1", "fixed")).toBeNull();
    expect(queue.queueOf(id).items.map((i) => i.text)).toEqual(["fixed", "drop me"]);
    expect(await queue.removeQueued(id, "q2")).toBeNull();
    expect(queue.queueOf(id).items.map((i) => i.text)).toEqual(["fixed"]);
    expect(await queue.removeQueued(id, "q9")).toBe("That message is not waiting any more.");
  });

  it("steers the running turn, and says when nothing runs any more", async () => {
    handlers["_localcode/steer"] = (p: any) => (p.text === "late" ? { accepted: false } : { accepted: true, id: "q5" });
    expect(await queue.steer(id, "use b")).toBe("steered");
    expect(sent.find((m) => m.method === "_localcode/steer")?.params).toEqual({ sessionId: id, text: "use b" });
    expect(await queue.steer(id, "late")).toBe("idle");
    handlers["_localcode/steer"] = () => { throw { code: -32602, message: "Steering and the queue are not available in chats with other agents." }; };
    expect(await queue.steer(id, "x")).toEqual({ error: "Steering and the queue are not available in chats with other agents." });
  });

  it("a steer the model got is a step of the turn, never a message of its own", async () => {
    void app.send("go");
    await flush();
    echo(id, "use b instead", { steer: true });
    const items = app.chatState(id).value.items;
    expect(items.at(-1)).toMatchObject({ type: "steer", text: "use b instead" });
    // Rewind counts your messages only.
    expect(items.filter((i) => i.type === "user")).toHaveLength(1);
  });

  it("two queued messages in a row stay two", async () => {
    echo(id, "one", { queued: true });
    echo(id, "two", { queued: true });
    expect(app.chatState(id).value.items.map((i) => i.type)).toEqual(["user", "user"]);
  });
});

describe("the queue another program sends", () => {
  it("is drawn only when well formed: known kinds, text only, capped", () => {
    expect(queue.cleanQueue(null)).toBeNull();
    expect(queue.cleanQueue({ paused: true })).toBeNull();
    const q = queue.cleanQueue({
      paused: true,
      items: [
        { id: "a", text: "fine", kind: "prompt", from: "Bob", late: true },
        { id: "b", text: 5, kind: "prompt" },
        { id: "c", text: "x", kind: "script" },
        "nope",
        { id: "d", text: "y".repeat(5000), kind: "steer", extra: "<img>" },
      ],
    });
    expect(q).toEqual({ paused: true, items: [{ id: "a", text: "fine", kind: "prompt", from: "Bob", late: true }, { id: "d", text: "y".repeat(4000), kind: "steer" }] });
    const many = queue.cleanQueue({ paused: false, items: Array.from({ length: 80 }, (_, i) => ({ id: `q${i}`, text: "t", kind: "prompt" })) });
    expect(many?.items).toHaveLength(queue.MAX_QUEUED);
    // Nothing left: nothing paused.
    expect(queue.cleanQueue({ paused: true, items: [] })).toEqual({ paused: false, items: [] });
  });

  it("an empty queue leaves the chat's entry, and a stopped agent takes every queue along", async () => {
    announce(id, false, [{ id: "q1", text: "a", kind: "prompt" }]);
    expect(queue.chatQueues.value.has(id)).toBe(true);
    announce(id, false, []);
    expect(queue.chatQueues.value.has(id)).toBe(false);
    announce(id, false, [{ id: "q1", text: "a", kind: "prompt" }]);
    app.agentStatus.value = { running: false, error: "gone" };
    expect(queue.chatQueues.value.size).toBe(0);
  });
});
