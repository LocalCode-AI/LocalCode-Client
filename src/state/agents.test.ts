import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo, AgentsList, SettingsPayload } from "../acp/types";

// A fake agent: each test says how a method answers.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const calls: Array<{ method: string; params: any }> = [];
const fake = {
  request: vi.fn(async (method: string, params?: any) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (!h) throw { code: -32601, message: `Method not found: ${method}` };
    return h(params);
  }),
};
let notify: (method: string, params: unknown) => void = () => {};
const openChat = vi.fn(async (_id: string) => {});

vi.mock("./app", async (importOriginal) => {
  const real = await importOriginal<typeof import("./app")>();
  return {
    ...real,
    agentClient: () => (real.agentStatus.value.running ? fake : null),
    onAgentNotification: (cb: typeof notify) => { notify = cb; },
    openChat,
  };
});

const { agentStatus, settings } = await import("./app");
const a = await import("./agents");
const tick = () => new Promise((r) => setTimeout(r, 0));

const agent = (id: string, name: string, kind: AgentInfo["kind"] = "localcode", state: AgentInfo["state"] = "idle"): AgentInfo =>
  ({ id, name, kind, cwd: kind === "localcode" ? `/p/${name}` : "", state, pid: 1, updatedAt: 1 });

const hub = (on: boolean | undefined): SettingsPayload => ({
  groups: ["Agent"],
  settings: on === undefined ? [] : [{ id: "hub", group: "Agent", label: "Talk to other agents", hint: "", kind: "toggle", value: on ? "on" : "off", on }],
});

let list: AgentsList;

beforeEach(async () => {
  for (const k of Object.keys(handlers)) delete handlers[k];
  calls.length = 0;
  openChat.mockClear();
  list = {
    agents: [
      agent("a_mine", "Fix the login", "localcode", "working"),
      agent("a_cdx", "codex 2", "foreign", "done"),
      agent("a_be", "backend", "localcode", "blocked"),
      agent("a_cl", "claude", "foreign", "idle"),
      agent("a_api", "api", "localcode", "idle"),
      agent("a_odd", "helper", "foreign", "working"),
    ],
    self: { s1: "a_mine" },
  };
  handlers["_localcode/agents/list"] = () => structuredClone(list);
  agentStatus.value = { running: false, error: null };
  settings.value = hub(true);
  a.agentPanel.value = null;
  await tick();
  calls.length = 0;
});

const listCalls = () => calls.filter((c) => c.method === "_localcode/agents/list").length;

describe("agents state", () => {
  it("lists the hub's agents once the agent runs, and nothing with the hub off", async () => {
    agentStatus.value = { running: true, error: null };
    await tick();
    expect(listCalls()).toBe(1);
    expect(a.agentRows.value.map((r) => r.agent.id)).toEqual(["a_api", "a_be", "a_cl", "a_cdx", "a_odd"]);

    settings.value = hub(false);
    await tick();
    expect(a.agentRows.value).toEqual([]);
    // Off: not even asked.
    calls.length = 0;
    await a.loadAgents();
    expect(listCalls()).toBe(0);

    // An agent too old to have the setting has no hub either.
    settings.value = hub(undefined);
    await tick();
    expect(a.hubOn.value).toBe(false);
    expect(a.agentRows.value).toEqual([]);
  });

  it("leaves this app's own chats out, puts LocalCode sessions first and names a foreign agent's kind", () => {
    const rows = a.groupAgents(list.agents, list.self);
    expect(rows.map((r) => r.agent.name)).toEqual(["api", "backend", "claude", "codex 2", "helper"]);
    expect(rows.map((r) => r.kind)).toEqual([null, null, "claude", "codex", "agent"]);
    // Without a self map every agent shows.
    expect(a.groupAgents(list.agents, {}).map((r) => r.agent.id)).toContain("a_mine");
  });

  it("loads again on agents/changed, one request after another however many arrive", async () => {
    agentStatus.value = { running: true, error: null };
    await tick();
    calls.length = 0;
    let release!: () => void;
    handlers["_localcode/agents/list"] = () => new Promise((r) => { release = () => r(structuredClone(list)); });
    notify("_localcode/agents/changed", {});
    notify("_localcode/agents/changed", {});
    notify("_localcode/agents/changed", {});
    notify("session/whatever", {});
    await tick();
    expect(listCalls()).toBe(1);
    list.agents = list.agents.filter((x) => x.id !== "a_be");
    release();
    await tick();
    // The three that came while the first was out make one more.
    expect(listCalls()).toBe(2);
    release();
    await tick();
    await tick();
    expect(listCalls()).toBe(2);
    expect(a.agentRows.value.map((r) => r.agent.id)).not.toContain("a_be");
  });

  it("opens an agent's panel, never a chat", async () => {
    agentStatus.value = { running: true, error: null };
    await tick();
    a.openAgent("a_be");
    expect(a.agentPanel.value).toBe("a_be");
    expect(openChat).not.toHaveBeenCalled();
  });

  it("keeps the same list when nothing in it changed, so nothing re-renders", async () => {
    agentStatus.value = { running: true, error: null };
    await tick();
    const before = a.agentList.value, self = a.selfAgents.value;
    // The same agents, with only the hub's clock moved on.
    list.agents = list.agents.map((x) => ({ ...x, updatedAt: 99 }));
    await a.loadAgents();
    expect(a.agentList.value).toBe(before);
    expect(a.selfAgents.value).toBe(self);
    list.agents[2] = { ...list.agents[2], state: "done" };
    await a.loadAgents();
    expect(a.agentList.value).not.toBe(before);
    expect(a.agentList.value[2].state).toBe("done");
  });

  it("closes the panel when its agent leaves the hub or the hub is turned off", async () => {
    agentStatus.value = { running: true, error: null };
    await tick();
    a.openAgent("a_be");
    list.agents = list.agents.filter((x) => x.id !== "a_be");
    await a.loadAgents();
    expect(a.agentPanel.value).toBe(null);
    a.openAgent("a_cl");
    settings.value = hub(false);
    await tick();
    expect(a.agentPanel.value).toBe(null);
  });

  it("sends as the user and gives back a refusal in words", async () => {
    agentStatus.value = { running: true, error: null };
    handlers["_localcode/agents/send"] = () => ({});
    expect(await a.sendToAgent("a_be", "run the tests")).toBe(null);
    expect(calls.find((c) => c.method === "_localcode/agents/send")?.params).toEqual({ target: "a_be", text: "run the tests" });
    handlers["_localcode/agents/send"] = () => { throw { code: -32002, message: "backend is still on your last message." }; };
    expect(await a.sendToAgent("a_be", "again")).toBe("backend is still on your last message.");
    agentStatus.value = { running: false, error: null };
    expect(await a.sendToAgent("a_be", "again")).toBe("The agent is not running.");
  });

  it("reads an agent's last answer; an empty one is none", async () => {
    agentStatus.value = { running: true, error: null };
    handlers["_localcode/agents/read"] = (p) => (p.target === "a_cdx" ? { answer: "All 42 tests pass.", state: "done" } : { answer: "", state: "idle" });
    expect(await a.readAgent("a_cdx")).toEqual({ answer: "All 42 tests pass.", state: "done" });
    expect(await a.readAgent("a_cl")).toEqual({ answer: null, state: "idle" });
    handlers["_localcode/agents/read"] = () => { throw { code: -32001, message: "That agent is not on the hub any more." }; };
    expect(await a.readAgent("a_cl")).toEqual({ error: "That agent is not on the hub any more." });
  });
});
