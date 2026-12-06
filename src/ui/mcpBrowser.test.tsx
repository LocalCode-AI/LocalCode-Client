// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerView, McpTemplateView, SettingView } from "../acp/types";

// Settings > Integrations > MCP servers > "Add browser": the agent's answers are set per test.
const calls: Array<{ method: string; params: unknown }> = [];
let answer: (method: string, params: any) => unknown = () => ({});
const fakeClient = { request: vi.fn(async (method: string, params?: unknown) => { calls.push({ method, params }); return answer(method, params); }) };
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  agentClient: () => fakeClient,
  onAgentNotification: () => {},
  setSetting: vi.fn(async () => null),
  completeFiles: async () => [],
}));

const app = await import("../state/app");
const state = await import("../state/mcp");
const { Settings } = await import("./Settings");

const COMMAND = "npx @playwright/mcp@0.0.86 --isolated";
const BROWSER: McpTemplateView = {
  id: "browser", title: "Browser (Playwright)", description: "Lets the agent open web pages, click, type and read them in a real browser",
  command: COMMAND, license: "Microsoft, Apache-2.0", homepage: "https://github.com/microsoft/playwright-mcp",
  needs: "Node.js 20 or newer (npx) and Chrome", firstStart: "npx downloads the package the first time it starts", added: false,
};
const ADDED: McpServerView = { name: "browser", scope: "user", source: "config.json", status: "starting", enabled: true, transport: "stdio", target: COMMAND, secrets: [], tools: [] };
const MCP_ROW: SettingView = { id: "mcp", group: "Integrations", label: "MCP servers", kind: "action", value: "none of yours", hint: "Programs that give the agent more tools" };

/** An agent with no servers yet; adding the browser makes it one of them. */
let added = false;
const agent = (method: string, params: any) => {
  if (method === "_localcode/mcp/list") return { servers: added ? [ADDED] : [] };
  if (method === "_localcode/mcp/templates") return { templates: [{ ...BROWSER, added }] };
  if (method === "_localcode/mcp/add") {
    if (params?.confirmed !== true) throw new Error("confirmed must be true");
    added = true;
    return { servers: [ADDED] };
  }
  throw new Error(`Method not found: ${method}`);
};

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => {
  await act(async () => { render(<Settings />, root); });
  await goTo("Integrations");
  await flush();
};
const addButton = () => [...root.querySelectorAll<HTMLButtonElement>(".mcp-template button")].find((b) => b.textContent === "Add browser") ?? null;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".mcp-confirm button")].find((b) => b.textContent === text)!;
const adds = () => calls.filter((c) => c.method === "_localcode/mcp/add");

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  calls.length = 0;
  added = false;
  answer = agent;
  state.mcpServers.value = null;
  state.mcpError.value = null;
  state.mcpTemplates.value = null;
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

/** Opens a section of the settings dialog by its name. */
const goTo = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>(".settings-tab")].find((x) => x.querySelector(".settings-tab-text > span")?.textContent === name);
  await act(() => { b?.click(); });
};

describe("Add browser in Settings > Integrations > MCP servers", () => {
  it("offers the browser under the servers, with what it gives the agent", async () => {
    await open();
    const list = $('ul[aria-label="Ready-made MCP servers"]')!;
    expect(list.querySelector(".mcp-name")!.textContent).toBe("Browser (Playwright)");
    expect(list.querySelector(".mcp-template-text")!.textContent).toMatch(/open web pages/);
    expect(addButton()!.getAttribute("aria-expanded")).toBe("false");
    expect(calls.map((c) => c.method)).toEqual(["_localcode/mcp/list", "_localcode/mcp/templates"]);
  });

  it("Add browser only shows the exact command, who makes it and what it needs; nothing is added yet", async () => {
    await open();
    await act(async () => { addButton()!.click(); });
    expect(addButton()!.getAttribute("aria-expanded")).toBe("true");
    const panel = $(`#${addButton()!.getAttribute("aria-controls")}`)!;
    expect(panel.querySelector(".mcp-command")!.textContent).toBe(COMMAND);
    const note = panel.querySelector(".mcp-confirm-note")!.textContent!;
    expect(note).toMatch(/Microsoft, Apache-2\.0\./);
    expect(note).toMatch(/Needs Node\.js 20 or newer \(npx\) and Chrome\./);
    expect(note).toMatch(/npx downloads the package the first time it starts\./);
    expect(note).toMatch(/asks you before it runs/);
    expect(adds()).toEqual([]);
  });

  it("Cancel closes it and adds nothing", async () => {
    await open();
    await act(async () => { addButton()!.click(); });
    await act(async () => { button("Cancel").click(); });
    await flush();
    expect(addButton()!.getAttribute("aria-expanded")).toBe("false");
    expect(adds()).toEqual([]);
  });

  it("Add and start adds it for the open folder, says it was asked, and the browser joins the list", async () => {
    await open();
    await act(async () => { addButton()!.click(); });
    await act(async () => { button("Add and start").click(); });
    await flush();
    expect(adds()).toEqual([{ method: "_localcode/mcp/add", params: { cwd: "C:\\work\\app", template: "browser", confirmed: true } }]);
    const servers = [...root.querySelectorAll('ul[aria-label="MCP servers"] .mcp-name')].map((n) => n.textContent);
    expect(servers).toEqual(["browser"]);
    // Added: the offer is gone.
    expect($('ul[aria-label="Ready-made MCP servers"]')).toBeNull();
  });

  it("a quick chat adds it as the user's own, without a folder", async () => {
    app.activeId.value = "q1";
    await open();
    await act(async () => { addButton()!.click(); });
    await act(async () => { button("Add and start").click(); });
    await flush();
    expect(adds()[0].params).toEqual({ template: "browser", confirmed: true });
  });

  it("a refusal says why and keeps the panel open", async () => {
    answer = (method, params) => {
      if (method === "_localcode/mcp/add") throw new Error("You already have an MCP server called browser. /mcp shows it.");
      return agent(method, params);
    };
    await open();
    await act(async () => { addButton()!.click(); });
    await act(async () => { button("Add and start").click(); });
    await flush();
    expect($(".mcp-confirm [role=alert]")!.textContent).toBe("You already have an MCP server called browser. /mcp shows it.");
    expect(addButton()!.getAttribute("aria-expanded")).toBe("true");
  });

  it("is not offered once added, nor by an agent without templates", async () => {
    added = true;
    await open();
    expect($('ul[aria-label="Ready-made MCP servers"]')).toBeNull();
    render(null, root);
    added = false;
    state.mcpTemplates.value = null;
    answer = (method, params) => {
      if (method === "_localcode/mcp/templates") throw new Error("Method not found: _localcode/mcp/templates");
      return agent(method, params);
    };
    await open();
    expect($('ul[aria-label="Ready-made MCP servers"]')).toBeNull();
    expect($('[data-setting="mcp"] .set-list-none')!.textContent).toMatch(/No MCP servers yet/);
  });

  it("has no dash in any text", async () => {
    await open();
    await act(async () => { addButton()!.click(); });
    expect($('[data-setting="mcp"]')!.textContent).not.toMatch(/[\u2013\u2014]/);
  });
});
