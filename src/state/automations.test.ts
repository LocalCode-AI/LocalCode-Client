// @vitest-environment jsdom
// Automations in the app: the editor's fields become the agent's format (and back), a run that
// starts puts its chat into the list and shows it running, one that fails is told even in the
// background, and a page that reloads during a run comes back to the page, the draft and the run.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};
const notified = vi.hoisted(() => [] as Array<{ kind: string; chatId: string }>);

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined || msg.id === undefined) return;
      asked.push({ method: msg.method, params: msg.params });
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: (e as Error).message } }));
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
vi.mock("./notify", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./notify")>()),
  notifyEvent: (e: { kind: string; chatId: string }) => { notified.push(e); },
}));

const chat = (id: string, title: string, extra: object = {}) => ({ id, title, cwd: "/repo", mode: "build", kind: "code", updatedAt: 1, ...extra });
const view = (over: object = {}) => ({
  id: "a_000000000001", name: "Morning review", cwd: "/repo", prompt: "/review", schedule: { kind: "weekdays", time: "08:30" },
  mode: "plan", allow: ["edit", "npm test"], enabled: true, createdAt: 1, updatedAt: 1, runs: [], next: 2e12, when: "Weekdays at 08:30", running: null, ...over,
});
let list = [view({ running: { runId: "r_000000000001", chatId: "c_run" }, runs: [{ id: "r_000000000001", at: 5, chatId: "c_run", result: "running", by: "schedule" }] })];
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [chat("c_run", "Automation: Morning review, 2026-12-02 08:30", { running: true, waiting: true })],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
  "_localcode/automations/list": () => ({ automations: list, clock: true }),
});

const app = await import("./app");
const auto = await import("./automations");
const notify = (method: string, params: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method, params }));

describe("the editor's fields", () => {
  const now = new Date(2026, 11, 2, 12, 0).getTime();

  it("become the agent's format, with the checks a person needs first", () => {
    const d = { ...auto.newDraft(now), name: " Nightly ", cwd: "/repo", prompt: "check it", words: ["edit"], more: "npm test\n\n  run_tests \nnpm test" };
    expect(auto.draftInput(d, now)).toEqual({
      input: { name: "Nightly", cwd: "/repo", prompt: "check it", schedule: { kind: "daily", time: "09:00" }, mode: "build", allow: ["edit", "npm test", "run_tests"], enabled: true },
    });
    expect(auto.draftInput({ ...d, name: "" }, now)).toEqual({ error: "Give it a name." });
    expect(auto.draftInput({ ...d, cwd: " " }, now)).toEqual({ error: "Pick the project folder it works in." });
    expect(auto.draftInput({ ...d, kind: "hours", every: "30" }, now)).toEqual({ error: "Every 1 to 24 hours." });
    expect(auto.draftInput({ ...d, kind: "once", at: "2026-12-01T10:00" }, now)).toEqual({ error: "That time has passed." });
    expect(auto.draftInput({ ...d, kind: "once", at: "2026-12-24T18:00" }, now)).toMatchObject({ input: { schedule: { kind: "once", at: new Date(2026, 11, 24, 18, 0).getTime() } } });
    expect(auto.draftInput({ ...d, kind: "weekdays", time: "7:00" }, now)).toEqual({ error: "Pick a time of day." });
  });

  it("come back from a saved one unchanged, so saving it as it is changes nothing", () => {
    const a = view({ schedule: { kind: "hours", every: 6, from: 123 }, allow: ["shell", "npm run lint"] }) as any;
    const d = auto.draftOf(a, now);
    expect(d).toMatchObject({ id: a.id, kind: "hours", every: "6", from: 123, words: ["shell"], more: "npm run lint" });
    expect(auto.draftInput(d, now)).toEqual({
      input: { id: a.id, name: a.name, cwd: a.cwd, prompt: a.prompt, schedule: { kind: "hours", every: 6, from: 123 }, mode: "plan", allow: ["shell", "npm run lint"], enabled: true },
    });
  });
});

describe("after a reload during a run", () => {
  beforeAll(async () => {
    // The page that reloaded had the automations open, with a new one half written.
    sessionStorage.setItem("localcode.automations", "1");
    sessionStorage.setItem("localcode.automationDraft", JSON.stringify({ ...auto.newDraft(), name: "Half written", busy: true }));
    auto.installAutomations();
    await app.start();
    await vi.waitFor(() => expect(asked.map((a) => a.method)).toContain("_localcode/automations/list"));
  });
  afterAll(() => sessionStorage.clear());

  it("opens the page again with the draft, not busy", () => {
    expect(app.page.value).toBe("automations");
    expect(auto.automationDraft.value).toMatchObject({ name: "Half written", busy: false });
  });

  it("shows the run going on, and its chat as running", async () => {
    await vi.waitFor(() => expect(auto.automationsLoaded.value).toBe(true));
    expect(auto.automations.value[0].running).toEqual({ runId: "r_000000000001", chatId: "c_run" });
    expect(app.chatState("c_run").value.running).toBe(true);
  });

  it("settles the run's chat when its turn ends, though this page started nothing", async () => {
    notify("_localcode/turn", { sessionId: "c_run", state: "end" });
    await vi.waitFor(() => expect(app.chatState("c_run").value.running).toBe(false));
  });

  it("keeps the draft for the next reload, and forgets it once closed", () => {
    auto.editDraft({ name: "Still here" });
    expect(JSON.parse(sessionStorage.getItem("localcode.automationDraft")!)).toMatchObject({ name: "Still here" });
    auto.closeDraft();
    expect(sessionStorage.getItem("localcode.automationDraft")).toBeNull();
  });
});

describe("a run the agent starts", () => {
  it("puts its chat in the list before its first step, and shows it running", async () => {
    list = [view()];
    notify("_localcode/automations/run", {
      automationId: "a_000000000001", name: "Morning review", runId: "r_000000000002", chatId: "c_new", state: "start",
      chat: chat("c_new", "Automation: Morning review, 2026-12-03 08:30", { running: true }),
    });
    await vi.waitFor(() => expect(app.chats.value.some((c) => c.id === "c_new")).toBe(true));
    notify("_localcode/turn", { sessionId: "c_new", state: "start" });
    notify("session/update", { sessionId: "c_new", update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "/review" }, _meta: { localcode: { queued: true } } } });
    await vi.waitFor(() => expect(app.chatState("c_new").value.running).toBe(true));
    expect(app.chatState("c_new").value.items.some((i) => i.type === "user")).toBe(true);
  });

  it("tells you when a run fails, even when the window is in the background", async () => {
    notify("_localcode/turn", { sessionId: "c_new", state: "end" });
    notify("_localcode/automations/run", { automationId: "a_000000000001", name: "Morning review", runId: "r_000000000002", chatId: "c_new", state: "end", result: "failed", note: "boom" });
    await vi.waitFor(() => expect(notified).toContainEqual({ kind: "failed", chatId: "c_new" }));
    // Its end as a turn says done too; the failure is what a batch shows for it.
    expect(notified.filter((n) => n.chatId === "c_new").map((n) => n.kind)).toEqual(["done", "failed"]);
  });

  it("ignores a notice that is not one", () => {
    const before = app.chats.value.length;
    auto.applyRunNotice({ state: "start", chat: chat("c_evil", "x") });
    auto.applyRunNotice(null);
    expect(app.chats.value.length).toBe(before);
  });
});

describe("Run now and the switch", () => {
  it("send what the agent needs, and put a refused switch back", async () => {
    handlers["_localcode/automations/run"] = () => { throw new Error("Morning review is running already."); };
    expect(await auto.runAutomationNow("a_000000000001")).toBe("Morning review is running already.");
    handlers["_localcode/automations/set"] = () => { throw new Error("nope"); };
    auto.automations.value = [view() as any];
    expect(await auto.setAutomationEnabled("a_000000000001", false)).toBe("nope");
    expect(auto.automations.value[0].enabled).toBe(true);
  });

  it("saves a new one and closes the editor", async () => {
    handlers["_localcode/automations/save"] = (p) => ({ automation: view({ ...p, id: "a_000000000002", when: "Daily at 09:00" }) });
    auto.automationDraft.value = { ...auto.newDraft(), name: "New", cwd: "/repo", prompt: "go" };
    expect(await auto.saveDraft()).toBe(true);
    expect(asked.at(-1)).toMatchObject({ method: "_localcode/automations/save", params: { name: "New", cwd: "/repo", prompt: "go", schedule: { kind: "daily", time: "09:00" } } });
    expect(auto.automationDraft.value).toBeNull();
    expect(auto.automations.value.some((a) => a.id === "a_000000000002")).toBe(true);
  });

  it("keeps the draft with the agent's sentence when it refuses", async () => {
    handlers["_localcode/automations/save"] = () => { throw new Error("The folder /gone does not exist."); };
    auto.automationDraft.value = { ...auto.newDraft(), name: "x", cwd: "/gone", prompt: "go" };
    expect(await auto.saveDraft()).toBe(false);
    expect(auto.automationDraft.value).toMatchObject({ busy: false, error: "The folder /gone does not exist." });
  });
});
