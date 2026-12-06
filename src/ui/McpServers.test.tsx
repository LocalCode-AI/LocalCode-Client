// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerView, SettingView } from "../acp/types";

// The agent's answers; each test sets what `_localcode/mcp/*` returns.
const calls: Array<{ method: string; params: unknown }> = [];
let answer: (method: string, params: any) => unknown = () => ({ servers: SERVERS });
const fakeClient = { request: vi.fn(async (method: string, params?: unknown) => { calls.push({ method, params }); return answer(method, params); }) };
let notify: (method: string, params: unknown) => void = () => {};
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  agentClient: () => fakeClient,
  onAgentNotification: (cb: typeof notify) => { notify = cb; },
  setSetting: vi.fn(async () => null),
  completeFiles: async () => [],
}));

const app = await import("../state/app");
const state = await import("../state/mcp");
const { Settings } = await import("./Settings");

const SERVERS: McpServerView[] = [
  { name: "github", scope: "user", source: "config.json", status: "connected", enabled: true, transport: "stdio", target: "npx -y github-mcp", secrets: ["GITHUB_TOKEN"], tools: ["create_issue", "search"] },
  { name: "db", scope: "project", source: ".mcp.json", status: "starting", enabled: true, transport: "stdio", target: "node db.js", secrets: [], tools: [] },
  { name: "web", scope: "user", source: "config.json", status: "error", error: "HTTP 401: the server wants authorization.", enabled: true, transport: "http", target: "https://h.io/mcp", secrets: ["Authorization"], tools: [] },
  { name: "notes", scope: "user", source: "config.json", status: "off", enabled: false, transport: "stdio", target: "notes-mcp", secrets: [], tools: [] },
  { name: "repo", scope: "project", source: ".mcp.json", status: "needs-approval", enabled: true, transport: "stdio", target: "./tool", secrets: [], tools: [] },
  { name: "other", scope: "project", source: ".mcp.json", status: "untrusted", enabled: true, transport: "stdio", target: "./x", secrets: [], tools: [] },
];

const MCP_ROW: SettingView = {
  id: "mcp", group: "Integrations", label: "MCP servers", kind: "action", value: "3 of yours",
  hint: "Programs that give the agent more tools, set in the config file or .mcp.json. Enter lists them",
};

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  calls.length = 0;
  answer = () => ({ servers: SERVERS });
  state.mcpServers.value = null;
  state.mcpError.value = null;
  app.chats.value = [
    { id: "c1", title: "app", cwd: "C:\\work\\app", mode: "build", updatedAt: 1 },
    { id: "q1", title: "quick", cwd: "", mode: "build", kind: "chat", updatedAt: 1 },
  ];
  app.activeId.value = "c1";
  app.settings.value = { groups: ["Integrations"], settings: [MCP_ROW] };
  app.page.value = "settings";
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const open = async () => {
  await act(async () => { render(<Settings />, root); });
  await goTo("Integrations");
  await flush();
};
const items = () => $$('ul[aria-label="MCP servers"] li');
const item = (name: string) => items().find((li) => li.querySelector(".mcp-name")!.textContent === name)!;

/** Opens a section of the settings dialog by its name. */
const goTo = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>(".settings-tab")].find((x) => x.querySelector(".settings-tab-text > span")?.textContent === name);
  await act(() => { b?.click(); });
};

describe("MCP servers in settings", () => {
  it("shows an MCP servers part under Integrations with each server, its state, what it runs and its tools", async () => {
    await open();
    expect($$(".set-sub-name").map((h) => h.textContent)).toEqual(["MCP servers"]);
    const row = $('[data-setting="mcp"]');
    expect(row.querySelector(".set-label")!.textContent).toBe("MCP servers");
    expect(row.querySelector(".set-hint")!.textContent).toBe("Programs that give the agent more tools, set in the config file or .mcp.json");
    expect(row.querySelector(".set-control .set-value")!.textContent).toBe("1 of 6 connected");
    // The list, and the ready-made servers that can be added under it.
    expect(calls).toEqual([{ method: "_localcode/mcp/list", params: { cwd: "C:\\work\\app" } }, { method: "_localcode/mcp/templates", params: {} }]);
    expect(items().map((li) => li.querySelector(".mcp-name")!.textContent)).toEqual(["github", "db", "web", "notes", "repo", "other"]);

    const knot = (name: string) => item(name).querySelector(".mcp-knot")!;
    expect(knot("github").className).toBe("mcp-knot is-on");
    expect(knot("github").getAttribute("aria-label")).toBe("Connected");
    expect(knot("db").className).toBe("mcp-knot is-starting");
    expect(knot("web").className).toBe("mcp-knot is-error");
    expect(knot("notes").className).toBe("mcp-knot");
    expect(knot("repo").getAttribute("aria-label")).toBe("Not allowed yet");

    expect(item("github").querySelector(".set-path")!.getAttribute("title")).toBe("npx -y github-mcp");
    expect(item("github").querySelector(".mcp-meta")!.textContent).toBe("2 tools");
    expect(item("github").querySelector(".mcp-meta")!.getAttribute("title")).toBe("create_issue, search");
    expect(item("repo").querySelector(".mcp-meta")!.textContent).toBe("project, not allowed yet");
    // An error says why, in its own line.
    expect(item("web").querySelector(".mcp-reason")!.textContent).toBe("HTTP 401: the server wants authorization.");
    expect(item("github").querySelector(".mcp-reason")).toBeNull();
  });

  it("switches: on where it may run, off where it is off or waits for a yes; a folder that is not trusted cannot be switched", async () => {
    await open();
    const sw = (name: string) => item(name).querySelector<HTMLButtonElement>("button[role=switch]")!;
    expect(sw("github").getAttribute("aria-checked")).toBe("true");
    expect(sw("github").getAttribute("aria-label")).toBe("MCP server github");
    expect(sw("notes").getAttribute("aria-checked")).toBe("false");
    expect(sw("repo").getAttribute("aria-checked")).toBe("false");
    expect(sw("other").disabled).toBe(true);
    expect(sw("other").title).toMatch(/Trust this folder first/);
    expect(item("notes").classList.contains("is-off")).toBe(true);
  });

  it("turning a server off asks the agent and shows its answer", async () => {
    answer = (method, params) => method === "_localcode/mcp/set"
      ? { servers: SERVERS.map((s) => (s.name === params.name ? { ...s, enabled: false, status: "off", tools: [] } : s)) }
      : { servers: SERVERS };
    await open();
    await act(async () => { item("github").querySelector<HTMLButtonElement>("button[role=switch]")!.click(); });
    await flush();
    expect(calls.at(-1)).toEqual({ method: "_localcode/mcp/set", params: { cwd: "C:\\work\\app", name: "github", enabled: false } });
    expect(item("github").querySelector("button[role=switch]")!.getAttribute("aria-checked")).toBe("false");
    expect($('[data-setting="mcp"] .set-value').textContent).toBe("0 of 6 connected");
  });

  it("a refusal puts the switch back and says why", async () => {
    answer = (method) => {
      if (method === "_localcode/mcp/set") throw new Error("Trust this folder first: project servers only start in trusted folders.");
      return { servers: SERVERS };
    };
    await open();
    await act(async () => { item("repo").querySelector<HTMLButtonElement>("button[role=switch]")!.click(); });
    await flush();
    expect(item("repo").querySelector("button[role=switch]")!.getAttribute("aria-checked")).toBe("false");
    expect($('[data-setting="mcp"] [role=alert]').textContent).toBe("Trust this folder first: project servers only start in trusted folders.");
  });

  it("follows the agent's changes while it is shown, and not after", async () => {
    await open();
    answer = () => ({ servers: SERVERS.map((s) => (s.name === "db" ? { ...s, status: "connected", tools: ["query"] } : s)) });
    await act(async () => { notify("_localcode/mcp/changed", {}); });
    await flush();
    expect(item("db").querySelector(".mcp-knot")!.className).toBe("mcp-knot is-on");
    await act(async () => { render(null, root); });
    const before = calls.length;
    notify("_localcode/mcp/changed", {});
    await flush();
    expect(calls.length).toBe(before);
  });

  it("asks for the user's servers only in a quick chat", async () => {
    app.activeId.value = "q1";
    await open();
    expect(calls[0]).toEqual({ method: "_localcode/mcp/list", params: {} });
  });

  it("says how to add one when there are none", async () => {
    answer = () => ({ servers: [] });
    await open();
    expect($('[data-setting="mcp"] .set-list-none').textContent).toBe('No MCP servers yet. Add them under "mcpServers" in config.json, or in .mcp.json of a trusted project.');
    expect($('[data-setting="mcp"] .set-value').textContent).toBe("None");
  });

  it("an agent without MCP says to update", async () => {
    answer = () => { throw new Error("Method not found: _localcode/mcp/list"); };
    await open();
    expect($('[data-setting="mcp"] .set-list-none').textContent).toBe("This agent version has no MCP servers. Update LocalCode.");
    // Until a list comes, the agent's own value.
    expect($('[data-setting="mcp"] .set-value').textContent).toBe("3 of yours");
  });

  it("never shows a secret's name or value, and no text has a dash", async () => {
    await open();
    const text = $('[data-setting="mcp"]').textContent!;
    expect(text).not.toMatch(/GITHUB_TOKEN|Authorization/);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});
