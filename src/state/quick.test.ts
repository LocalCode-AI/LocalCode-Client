// @vitest-environment jsdom
// The main window's half of quick entry: the quick window asks over events, the chat runs here
// without taking the window from what it shows, and what the quick window shows goes back to it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { QUICK_EVENTS as EV, QUICK_IMAGE_MAX, readAsk, shortcutLabel, type QuickInit, type QuickSnapshot } from "../quick/protocol";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: Array<{ method: string; params: any }> = [];
const notified: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined) return;
      if (msg.id === undefined) { notified.push({ method: msg.method, params: msg.params }); return; }
      asked.push({ method: msg.method, params: msg.params });
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: (e as Error).message } }));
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

const chat = (id: string, extra: object) => ({ id, title: id, mode: "build", updatedAt: 1, ...extra });
const update = (sessionId: string, u: object) => lineCb(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } }));
const say = (sessionId: string, text: string) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

// A turn the test ends by hand: the prompt's answer waits for `finish`.
let finish: (() => void) | null = null;
let nextId = 0;
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [
    chat("p_old", { cwd: "C:\\work\\api", kind: "code", updatedAt: 10 }),
    chat("p_new", { cwd: "C:\\work\\web", kind: "code", updatedAt: 30 }),
    chat("p_again", { cwd: "C:\\work\\api", kind: "code", updatedAt: 20 }),
    chat("q_x", { cwd: "", kind: "chat", updatedAt: 40 }),
    chat("a_claude", { cwd: "C:\\work\\other", kind: "code", agent: "claude", updatedAt: 50 }),
  ],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
  "session/new": (p: any) => {
    if (p.cwd === "C:\\work\\gone") throw new Error("The folder C:\\work\\gone does not exist.");
    return { sessionId: `s${++nextId}`, modes: { currentModeId: "build", availableModes: [] } };
  },
  "session/prompt": (p: any) => new Promise((resolve) => {
    finish = () => { finish = null; resolve({ stopReason: "end_turn" }); };
    queueMicrotask(() => say(p.sessionId, "Closures keep "));
  }),
});

const app = await import("./app");
const quick = await import("./quick");

/** The quick window, as the host sees it: what it sends, and everything it got back. */
const listeners = new Map<string, (p: unknown) => void>();
const got: Array<{ event: string; payload: any }> = [];
const fromQuick = (event: string, payload?: unknown) => listeners.get(event)!(payload ?? null);
const lastState = (): QuickSnapshot | null => [...got].reverse().find((g) => g.event === EV.state)?.payload ?? null;
const lastInit = (): QuickInit => [...got].reverse().find((g) => g.event === EV.init)!.payload;

beforeAll(async () => {
  quick.initQuickHost({ on: (e, cb) => listeners.set(e, cb), emit: (event, payload) => got.push({ event, payload }) });
  await app.start();
  // Once connected the host says what it has, without being asked.
  await vi.waitFor(() => expect(got.some((g) => g.event === EV.init)).toBe(true));
});
afterAll(() => { quick.resetQuickHost(); sessionStorage.clear(); });

describe("the quick window's places", () => {
  it("are a quick chat, then LocalCode's recent project folders, each once, newest first", () => {
    fromQuick(EV.hello);
    const init = lastInit();
    expect(init.down).toBeNull();
    expect(init.places.map((p) => p.label)).toEqual(["Quick chat", "web", "api"]);
    expect(init.places[1]).toMatchObject({ hint: "C:\\work\\web", target: { kind: "project", cwd: "C:\\work\\web" } });
  });
});

describe("a question from the quick window", () => {
  it("runs in a new quick chat that does not take the window from what it shows", async () => {
    await app.openChat("p_old");
    asked.length = 0;
    fromQuick(EV.ask, { text: "  What is a closure?  ", target: { kind: "chat" }, images: [{ data: "aGk=", mimeType: "image/png" }], followUp: false });
    await vi.waitFor(() => expect(asked.some((a) => a.method === "session/prompt")).toBe(true));
    expect(asked.find((a) => a.method === "session/new")!.params).toEqual({ mcpServers: [], _meta: { localcode: { kind: "chat" } } });
    const prompt = asked.find((a) => a.method === "session/prompt")!.params;
    expect(prompt.prompt).toEqual([{ type: "text", text: "What is a closure?" }, { type: "image", data: "aGk=", mimeType: "image/png" }]);
    // The window stays on the chat it showed; the new chat is in the list.
    expect(app.activeId.value).toBe("p_old");
    expect(app.chats.value[0]).toMatchObject({ id: prompt.sessionId, kind: "chat" });
  });

  it("streams the answer back as it comes, then says it is done", async () => {
    await vi.waitFor(() => expect(lastState()?.turns[0].answer).toBe("Closures keep "));
    expect(lastState()).toMatchObject({ status: "running", place: "Quick chat", turns: [{ question: "What is a closure?" }] });
    const id = lastState()!.chatId!;
    update(id, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read notes.md", kind: "read", status: "in_progress" });
    await vi.waitFor(() => expect(lastState()?.step).toBe("Read notes.md"));
    say(id, "their scope.");
    finish!();
    await vi.waitFor(() => expect(lastState()?.status).toBe("done"));
    expect(lastState()!.turns[0].answer).toBe("Closures keep \n\ntheir scope.");
    expect(lastState()!.step).toBeNull();
  });

  it("asks a follow-up in the same chat", async () => {
    const id = lastState()!.chatId;
    asked.length = 0;
    fromQuick(EV.ask, { text: "And in loops?", target: { kind: "chat" }, images: [], followUp: true });
    await vi.waitFor(() => expect(asked.some((a) => a.method === "session/prompt")).toBe(true));
    expect(asked.some((a) => a.method === "session/new")).toBe(false);
    expect(asked.find((a) => a.method === "session/prompt")!.params.sessionId).toBe(id);
    await vi.waitFor(() => expect(lastState()?.turns.map((t) => t.question)).toEqual(["What is a closure?", "And in loops?"]));
  });

  it("is refused while its chat still answers, and Stop cancels that turn", async () => {
    const id = lastState()!.chatId!;
    asked.length = 0;
    fromQuick(EV.ask, { text: "Another?", target: { kind: "chat" }, images: [], followUp: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(asked.some((a) => a.method === "session/prompt")).toBe(false);
    fromQuick(EV.stop);
    expect(notified).toContainEqual({ method: "session/cancel", params: { sessionId: id } });
    finish!();
    await vi.waitFor(() => expect(lastState()?.status).toBe("done"));
  });

  it("shows a question the agent waits on as waiting, for an answer in LocalCode", async () => {
    asked.length = 0;
    fromQuick(EV.ask, { text: "Fix the build", target: { kind: "project", cwd: "C:\\work\\web" }, images: [], followUp: false });
    await vi.waitFor(() => expect(asked.some((a) => a.method === "session/prompt")).toBe(true));
    expect(asked.find((a) => a.method === "session/new")!.params).toEqual({ cwd: "C:\\work\\web", mcpServers: [] });
    const id = asked.find((a) => a.method === "session/prompt")!.params.sessionId;
    lineCb(JSON.stringify({ jsonrpc: "2.0", id: 901, method: "session/request_permission", params: { sessionId: id, toolCall: { toolCallId: "t9", title: "Edit a.ts" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }] } }));
    await vi.waitFor(() => expect(lastState()).toMatchObject({ status: "waiting", place: "web" }));
    app.answerPermissionIn(id, "allow");
    finish!();
    await vi.waitFor(() => expect(lastState()?.status).toBe("done"));
  });

  it("opens its chat in LocalCode when handed over, and the next quick entry starts empty", async () => {
    const id = lastState()!.chatId!;
    fromQuick(EV.open, id);
    await vi.waitFor(() => expect(app.activeId.value).toBe(id));
    await vi.waitFor(() => expect(lastState()).toBeNull());
    // Nothing that is not a chat in the list is opened.
    fromQuick(EV.open, "../../etc");
    fromQuick(EV.open, { id });
    expect(app.activeId.value).toBe(id);
  });

  it("never starts a chat in a folder that is not one of the places", async () => {
    asked.length = 0;
    fromQuick(EV.ask, { text: "Read my files", target: { kind: "project", cwd: "C:\\Users\\someone" }, images: [], followUp: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(asked.some((a) => a.method === "session/new")).toBe(false);
  });

  it("says why when no chat could be started", async () => {
    const was = app.chats.value;
    app.chats.value = [...was, { id: "p_gone", title: "x", cwd: "C:\\work\\gone", mode: "build", kind: "code", updatedAt: 99 }];
    fromQuick(EV.ask, { text: "Hello", target: { kind: "project", cwd: "C:\\work\\gone" }, images: [], followUp: false });
    await vi.waitFor(() => expect(lastState()?.status).toBe("error"));
    expect(lastState()).toMatchObject({ chatId: null, error: "The folder C:\\work\\gone does not exist.", turns: [{ question: "Hello" }] });
    app.chats.value = was;
    app.globalError.value = null;
  });

  it("says the agent is not running instead of asking it", async () => {
    const was = app.agentStatus.value;
    app.agentStatus.value = { running: false, error: null };
    fromQuick(EV.hello);
    expect(lastInit().down).toBe("The agent is not running. Open LocalCode to start it.");
    asked.length = 0;
    fromQuick(EV.ask, { text: "Hi", target: { kind: "chat" }, images: [], followUp: false });
    await vi.waitFor(() => expect(lastState()?.status).toBe("error"));
    expect(asked).toEqual([]);
    app.agentStatus.value = was;
  });

  it("starts over on reset: the window empties, the chat stays in LocalCode", async () => {
    fromQuick(EV.ask, { text: "One more", target: { kind: "chat" }, images: [], followUp: false });
    await vi.waitFor(() => expect(lastState()?.chatId).toBeTruthy());
    const id = lastState()!.chatId!;
    finish!();
    fromQuick(EV.reset);
    await vi.waitFor(() => expect(lastState()).toBeNull());
    expect(app.chats.value.some((c) => c.id === id)).toBe(true);
    expect(sessionStorage.getItem("localcode.quickChat")).toBeNull();
  });
});

describe("while this window is hidden in the tray", () => {
  it("sends the end of an answer at once, though the page's timers wait", async () => {
    fromQuick(EV.ask, { text: "Timers?", target: { kind: "chat" }, images: [], followUp: false });
    await vi.waitFor(() => expect(lastState()?.turns[0].answer).toBe("Closures keep "));
    const id = lastState()!.chatId!;
    // A hidden page's timers may not run for a second or more: none run here.
    vi.useFakeTimers();
    try {
      say(id, "held ");
      say(id, "back.");
      finish!();
      for (let i = 0; i < 50; i++) await Promise.resolve();
      expect(lastState()).toMatchObject({ status: "done", turns: [{ question: "Timers?", answer: "Closures keep held back." }] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what the quick window may send", () => {
  it("is checked field by field", () => {
    const ok = { text: "Hi", target: { kind: "chat" }, images: [], followUp: false };
    expect(readAsk(ok)).toEqual(ok);
    expect(readAsk(null)).toBeNull();
    expect(readAsk({ ...ok, text: "   " })).toBeNull();
    expect(readAsk({ ...ok, text: "x".repeat(20_001) })).toBeNull();
    expect(readAsk({ ...ok, target: { kind: "project" } })).toBeNull();
    expect(readAsk({ ...ok, target: { kind: "shell", cwd: "/" } })).toBeNull();
    // Pictures: only the usual kinds, as base64, not too big, not too many.
    expect(readAsk({ ...ok, images: [{ data: "aGk=", mimeType: "image/svg+xml" }] })).toBeNull();
    expect(readAsk({ ...ok, images: [{ data: "<script>", mimeType: "image/png" }] })).toBeNull();
    expect(readAsk({ ...ok, images: [{ data: "A".repeat(Math.ceil(QUICK_IMAGE_MAX / 3) * 4 + 4), mimeType: "image/png" }] })).toBeNull();
    expect(readAsk({ ...ok, images: Array.from({ length: 5 }, () => ({ data: "aGk=", mimeType: "image/png" })) })).toBeNull();
    // Only a real true asks a follow-up.
    expect(readAsk({ ...ok, followUp: "yes" })!.followUp).toBe(false);
  });

  it("names the keys as the keyboard in front of you does", () => {
    expect(shortcutLabel("Ctrl+Alt+Space", false)).toBe("Ctrl+Alt+Space");
    expect(shortcutLabel("Shift+Super+K", false)).toBe("Shift+Win+K");
    expect(shortcutLabel("Alt+Super+K", true)).toBe("Option+Cmd+K");
  });
});
