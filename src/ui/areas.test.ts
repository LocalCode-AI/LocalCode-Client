// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

// A scripted agent behind a fake transport, as in state/app.test.ts.
type Handler = (params: any, notify: (update: unknown) => void) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
let session = 0;
/** Requests the app sent, in order. */
const sent: Array<{ method: string; params: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      sent.push({ method: msg.method, params: msg.params });
      const notify = (update: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params?.sessionId, update } }));
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params, notify)) ?? null }));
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

// The folder dialog: it must never open for a quick chat.
const pickFolder = vi.fn(async () => "/picked");
vi.mock("./files", async (orig) => ({ ...(await orig<typeof import("./files")>()), pickFolder }));

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  // An older agent's chat file has no kind: a code chat.
  "_localcode/chats/list": () => [{ id: "old", title: "Old project chat", cwd: "/legacy", mode: "build", updatedAt: 1 }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/new": () => ({ sessionId: `s${++session}`, modes: { currentModeId: "build", availableModes: [] } }),
  "session/load": () => ({}),
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const actions = await import("./actions");
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  await app.start();
});

describe("new chat", () => {
  it("opens a quick chat at once in the Chat area: no folder dialog, no folder sent", async () => {
    ui.setAreaValue("chat");
    pickFolder.mockClear();
    await actions.startNewChat();
    expect(pickFolder).not.toHaveBeenCalled();
    const req = sent.filter((r) => r.method === "session/new").at(-1)!;
    expect(req.params._meta).toEqual({ localcode: { kind: "chat" } });
    expect(req.params.cwd).toBeUndefined();
    const id = app.activeId.value!;
    expect(app.chats.value.find((c) => c.id === id)).toMatchObject({ kind: "chat", cwd: "", title: "New chat" });
    expect(ui.area.value).toBe("chat");
  });

  it("asks for a folder in the Code area, and a project chat opened from the Chat area moves to Code", async () => {
    ui.setAreaValue("code");
    pickFolder.mockClear();
    await actions.startNewChat();
    expect(pickFolder).toHaveBeenCalledOnce();
    expect(sent.filter((r) => r.method === "session/new").at(-1)!.params).toEqual({ cwd: "/picked", mcpServers: [] });

    ui.setAreaValue("chat");
    await actions.startProjectChat();
    expect(ui.area.value).toBe("code");
  });

  it("remembers the area for the next start", () => {
    ui.setAreaValue("chat");
    expect(localStorage.getItem("localcode.area")).toBe("chat");
    ui.setAreaValue("code");
    expect(localStorage.getItem("localcode.area")).toBe("code");
  });
});

describe("switching areas", () => {
  it("keeps every chat's state, a running stream included; only what is on screen changes", async () => {
    let finish: () => void = () => {};
    let push: (text: string) => void = () => {};
    handlers["session/prompt"] = (_p, notify) => {
      push = (text) => notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
      push("first ");
      return new Promise((r) => { finish = () => r({ stopReason: "end_turn" }); });
    };
    ui.setAreaValue("code");
    const code = (await app.newChat("/project"))!;
    const turn = app.send("explain the loader");
    await tick();
    expect(app.chatState(code).value.running).toBe(true);

    // Over to Chat while the answer streams; a quick chat there, then back.
    actions.switchArea("chat");
    expect(ui.area.value).toBe("chat");
    expect(app.activeId.value).not.toBe(code);
    const quick = (await app.newChat())!;
    push("second ");
    await tick();
    actions.switchArea("code");
    expect(app.activeId.value).toBe(code);
    const st = app.chatState(code).value;
    expect(st.running).toBe(true);
    expect(st.items.filter((i) => i.type === "assistant").map((i) => i.type === "assistant" && i.text)).toEqual(["first second "]);

    // And the quick chat comes back where it was left.
    actions.switchArea("chat");
    expect(app.activeId.value).toBe(quick);
    actions.switchArea("code");
    push("third");
    finish();
    await turn;
    expect(app.chatState(code).value.running).toBe(false);
    expect(app.chatState(code).value.items.at(-1)).toMatchObject({ type: "assistant", text: "first second third" });
  });

  it("shows no chat in an area whose last chat is gone", async () => {
    ui.setAreaValue("chat");
    const quick = (await app.newChat())!;
    actions.switchArea("code");
    handlers["_localcode/chats/delete"] = () => ({});
    await app.deleteChat(quick);
    actions.switchArea("chat");
    expect(app.activeId.value).toBeNull();
  });
});

describe("after an agent restart", () => {
  it("loads the chat an area brings back, since the new agent does not know it yet", async () => {
    ui.setAreaValue("code");
    const code = (await app.newChat("/project"))!;
    const quick = (await app.newChat())!;
    actions.switchArea("code");
    expect(app.activeId.value).toBe(code);
    // Both were used, so the new agent lists them from their files.
    const listed = [...app.chats.value];
    const list = handlers["_localcode/chats/list"];
    handlers["_localcode/chats/list"] = () => listed;
    await app.restartAgent();
    handlers["_localcode/chats/list"] = list;
    const loads = () => sent.filter((r) => r.method === "session/load" && r.params.sessionId === quick).length;
    const before = loads();
    actions.switchArea("chat");
    expect(app.activeId.value).toBe(quick);
    await tick();
    expect(loads()).toBe(before + 1);
  });
});

describe("an empty quick chat", () => {
  it("is reused by New chat in the Chat area instead of stacking another one", async () => {
    handlers["session/prompt"] = () => ({ stopReason: "end_turn" });
    ui.setAreaValue("chat");
    const first = (await app.newChat())!;
    const news = () => sent.filter((r) => r.method === "session/new").length;
    const before = news();
    await actions.startNewChat();
    await actions.startQuickChat();
    expect(news()).toBe(before);
    expect(app.activeId.value).toBe(first);
    // Once it has a message, New chat starts another.
    await app.send("hello");
    await actions.startNewChat();
    expect(news()).toBe(before + 1);
    expect(app.activeId.value).not.toBe(first);
  });
});

describe("opening a chat", () => {
  it("switches to its area, and loads a quick chat without a folder; an old chat without a kind is a code chat", async () => {
    ui.setAreaValue("chat");
    await app.openChat("old");
    expect(ui.area.value).toBe("code");
    expect(sent.filter((r) => r.method === "session/load").at(-1)!.params).toMatchObject({ sessionId: "old", cwd: "/legacy" });

    app.chats.value = [...app.chats.value, { id: "q", title: "Quick", cwd: "", mode: "build", kind: "chat", updatedAt: 2 }];
    await app.openChat("q");
    expect(ui.area.value).toBe("chat");
    const load = sent.filter((r) => r.method === "session/load").at(-1)!.params;
    expect(load.sessionId).toBe("q");
    expect("cwd" in load).toBe(false);
  });
});

describe("slash commands", () => {
  it("are each chat's own: a quick chat lists fewer than a project chat", async () => {
    ui.setAreaValue("code");
    const code = (await app.newChat("/project"))!;
    const quick = (await app.newChat())!;
    const announce = (id: string, names: string[]) => lineCb(JSON.stringify({
      jsonrpc: "2.0", method: "session/update",
      params: { sessionId: id, update: { sessionUpdate: "available_commands_update", availableCommands: names.map((name) => ({ name, description: name })) } },
    }));
    announce(code, ["undo", "compact", "review", "init"]);
    announce(quick, ["compact"]);
    expect(app.chatCommands.value.get(code)!.map((c) => c.name)).toEqual(["undo", "compact", "review", "init"]);
    expect(app.chatCommands.value.get(quick)!.map((c) => c.name)).toEqual(["compact"]);
  });
});
