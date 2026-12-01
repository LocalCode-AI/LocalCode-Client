// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatInfo, NotifyEvent } from "./notify";

// Which events the app hands to the notifications: a scripted agent behind a fake transport, and
// the notifications module watched.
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
        const reply = h ? { result: (await h(msg.params)) ?? null } : { error: { code: -32601, message: "nope" } };
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }));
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

const events: NotifyEvent[] = [];
let wiring: { info: (id: string) => ChatInfo; open: (id: string) => void } | null = null;
vi.mock("./notify", async (real) => ({
  ...(await real<typeof import("./notify")>()),
  notifyEvent: (e: NotifyEvent) => { events.push(e); },
  initNotifications: async (opts: { info: (id: string) => ChatInfo; open: (id: string) => void }) => { wiring = opts; },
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
await app.start();
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const push = (msg: object) => lineCb(JSON.stringify({ jsonrpc: "2.0", ...msg }));

let id: string;
beforeEach(async () => {
  id = (await app.newChat("/project"))!;
  events.length = 0;
});

describe("what the app tells the notifications", () => {
  it("starts them with the chats' titles and a way to open a chat", () => {
    expect(wiring).not.toBeNull();
    app.chats.value = [
      { id: "x", title: "Fix the build", cwd: "/p", mode: "build", updatedAt: 0 },
      { id: "y", title: "Port it", cwd: "/p", mode: "build", updatedAt: 0, agent: "claude" },
    ];
    expect(wiring!.info("x")).toEqual({ title: "Fix the build" });
    expect(wiring!.info("y")).toEqual({ title: "Port it", agent: "Claude Code" });
    expect(wiring!.info("gone")).toEqual({ title: "" });
  });

  it("a finished turn of yours", async () => {
    handlers["session/prompt"] = () => ({ stopReason: "end_turn" });
    await app.send("hello");
    expect(events).toEqual([{ kind: "done", chatId: id }]);
  });

  it("not a turn you stopped", async () => {
    handlers["session/prompt"] = () => ({ stopReason: "cancelled" });
    await app.send("hello");
    expect(events).toEqual([]);
  });

  it("a permission question", async () => {
    push({ id: 77, method: "session/request_permission", params: { sessionId: id, toolCall: { toolCallId: "t9", title: "Edit a.ts" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] } });
    await flush();
    expect(events).toEqual([{ kind: "waiting", chatId: id }]);
    app.answerPermission("allow");
  });

  it("the end of a turn another agent started", async () => {
    push({ method: "_localcode/turn", params: { sessionId: id, state: "start" } });
    push({ method: "_localcode/turn", params: { sessionId: id, state: "end" } });
    await flush();
    expect(events).toEqual([{ kind: "done", chatId: id }]);
  });
});
