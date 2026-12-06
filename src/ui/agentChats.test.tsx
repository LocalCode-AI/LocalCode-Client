// @vitest-environment jsdom
// Chats with other agents (Claude Code, Codex, ...): the Agents area, its headings, and new chats
// that ask the agent for `_meta.localcode.agent`.
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";

// A scripted agent behind a fake transport, as in areas.test.ts.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
let session = 0;
const sent: Array<{ method: string; params: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      sent.push({ method: msg.method, params: msg.params });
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

const pickFolder = vi.fn(async () => "/work");
vi.mock("./files", async (orig) => ({ ...(await orig<typeof import("./files")>()), pickFolder }));

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [
    { id: "a_claude000001", title: "Fix the parser", cwd: "/repo", mode: "build", kind: "code", agent: "claude", updatedAt: 5 },
    { id: "c_local0000001", title: "Local chat", cwd: "/repo", mode: "build", kind: "code", updatedAt: 4 },
  ],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [
    { kind: "claude", title: "Claude Code", available: true, command: "npx", setup: "Needs Node.js." },
    { kind: "codex", title: "Codex", available: true, command: "npx", setup: "Needs Node.js." },
    { kind: "gemini", title: "Gemini CLI", available: false, command: "gemini", setup: "Needs Gemini CLI." },
    { kind: "opencode", title: "opencode", available: false, command: "opencode", setup: "Needs opencode." },
  ],
  "session/new": () => ({ sessionId: `a_new${String(++session).padStart(9, "0")}`, modes: { currentModeId: "build", availableModes: [] } }),
  "session/load": () => ({}),
  "_localcode/agents/sessions": () => [
    { agent: "claude", sessionId: "11111111-2222-4333-8444-555555555555", title: "Speed up checkout", cwd: "/shop", updatedAt: Date.now() - 60_000, live: true, chatId: null },
    { agent: "claude", sessionId: "22222222-2222-4333-8444-555555555555", title: "Already opened", cwd: "/shop", updatedAt: 3, live: false, chatId: "a_claude000001" },
  ],
  "_localcode/agents/open": (p: any) => ({ id: "a_opened000001", title: "Speed up checkout", cwd: "/shop", mode: "build", kind: "code", agent: p.agent, updatedAt: Date.now(), following: true }),
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const group = await import("../state/group");
const actions = await import("./actions");
const { wayTo } = await import("./chatSwitch");
const { Sidebar } = await import("./Sidebar");
const external = await import("../state/external");
const { ChatView } = await import("./ChatView");

beforeAll(async () => {
  localStorage.clear();
  await app.start();
});

describe("the Agents area", () => {
  it("lists the agents the LocalCode agent reports, and files their chats there, not in Code", () => {
    expect(app.agentKinds.value.map((k) => k.kind)).toEqual(["claude", "codex", "gemini", "opencode"]);
    const claude = app.chats.value.find((c) => c.agent === "claude")!;
    expect(group.chatArea(claude)).toBe("agents");
    expect(group.areaGroups(app.chats.value, "code").flatMap((g) => g.chats.map((c) => c.id))).toEqual(["c_local0000001"]);
    const agents = group.areaGroups(app.chats.value, "agents", Date.now(), group.AGENT_ORDER);
    expect(agents.map((g) => [g.key, g.chats.length])).toEqual([["claude", 1], ["codex", 0], ["gemini", 0], ["opencode", 0]]);
    // Without `keep`, only agents that have chats.
    expect(group.areaGroups(app.chats.value, "agents").map((g) => g.key)).toEqual(["claude"]);
  });

  it("starts a chat with the chosen agent in a folder it asks for", async () => {
    ui.setAreaValue("agents");
    pickFolder.mockClear();
    await actions.startAgentChat("codex");
    expect(pickFolder).toHaveBeenCalledOnce();
    expect(sent.filter((r) => r.method === "session/new").at(-1)!.params).toEqual({ cwd: "/work", mcpServers: [], _meta: { localcode: { agent: "codex" } } });
    const open = app.chats.value.find((c) => c.id === app.activeId.value)!;
    expect(open).toMatchObject({ agent: "codex", cwd: "/work", kind: "code" });
    expect(ui.area.value).toBe("agents");
    // Ctrl+N in Agents: the agent of the open chat again.
    await actions.startNewChat();
    expect(sent.filter((r) => r.method === "session/new").at(-1)!.params._meta).toEqual({ localcode: { agent: "codex" } });
  });

  it("does not start an agent that is not installed, and says what it needs", async () => {
    const before = sent.filter((r) => r.method === "session/new").length;
    pickFolder.mockClear();
    await actions.startAgentChat("gemini");
    expect(pickFolder).not.toHaveBeenCalled();
    expect(sent.filter((r) => r.method === "session/new")).toHaveLength(before);
  });

  it("lies below Code: switching there moves the view up, and back down", () => {
    const local = "c_local0000001", claude = "a_claude000001";
    expect(wayTo(local, claude, false)).toBe(1);
    expect(wayTo(claude, local, false)).toBe(-1);
  });

  it("shows every agent in the sidebar, with its new chat button and whether it is installed", async () => {
    ui.setAreaValue("agents");
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const heads = [...root.querySelectorAll(".side-agent-head")];
    expect(heads.map((h) => h.querySelector("h2")!.textContent)).toEqual(["Claude Code", "Codex", "Gemini CLInot installed", "opencodenot installed"]);
    expect(heads[0].querySelector(".side-agent-new")!.getAttribute("aria-label")).toBe("New chat with Claude Code");
    expect(root.textContent).toContain("Fix the parser");
    expect(root.textContent).not.toContain("Local chat");
    expect([...root.querySelectorAll(".segment")].map((s) => s.textContent)).toEqual(["Chat", "Code", "Agents"]);
    render(null, root);
    root.remove();
  });

  it("lists the agent's terminal sessions not opened yet under it, and opens one as a chat", async () => {
    ui.setAreaValue("agents");
    await external.refreshExternal();
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sidebar />, root); });
    const rows = [...root.querySelectorAll(".terminal-row")];
    expect(rows.map((r) => r.querySelector(".side-row-title")!.textContent)).toEqual(["Speed up checkout"]);
    expect(rows[0].querySelector(".terminal-dot.is-live")).not.toBeNull();
    await act(async () => { (rows[0] as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(sent.filter((r) => r.method === "_localcode/agents/open").at(-1)!.params).toEqual({ agent: "claude", sessionId: "11111111-2222-4333-8444-555555555555" });
    expect(app.activeId.value).toBe("a_opened000001");
    expect(sent.filter((r) => r.method === "session/load").at(-1)!.params.sessionId).toBe("a_opened000001");
    // Opened, it is a chat now: no longer among the terminal sessions.
    expect(root.querySelectorAll(".terminal-row")).toHaveLength(0);
    render(null, root);
    root.remove();
  });

  it("says in the header while the chat follows its terminal session, and stops saying it when that ends", async () => {
    expect(app.activeId.value).toBe("a_opened000001");
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<ChatView />, root); });
    const hint = root.querySelector(".chat-head-tools .follow-hint");
    expect(hint?.textContent).toBe("Following the terminal session");
    expect(hint?.getAttribute("role")).toBe("status");
    expect(hint?.querySelector(".terminal-dot.is-live")).not.toBeNull();
    // The hint stands left of the agent's badge.
    expect(hint?.nextElementSibling?.classList.contains("agent-badge")).toBe(true);
    // You wrote in the app (or the session went quiet): the agent says it stopped.
    await act(async () => {
      lineCb(JSON.stringify({ jsonrpc: "2.0", method: "_localcode/agents/following", params: { sessionId: "a_opened000001", following: false } }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(app.chats.value.find((c) => c.id === "a_opened000001")?.following).toBeUndefined();
    const leaving = root.querySelector(".follow-hint");
    // It leaves with its animation, or at once where animations are off.
    expect(leaving === null || leaving.classList.contains("is-leaving")).toBe(true);
    render(null, root);
    root.remove();
  });
});
