// @vitest-environment jsdom
// The parts added in December 2026, each against a scripted agent: the advent calendar (doors,
// taking a gift), subagents made in the app, the usage ring, accept edits, arranging the window,
// folding an agent's chats away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined || msg.method === undefined) return;
      asked.push({ method: msg.method, params: msg.params });
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: e }));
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

const day = (d: string, out: number) => ({ day: d, turns: 1, tokensOut: out, tokensIn: out * 2 });
let subagents: any[] = [];
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c_a", title: "Alpha", cwd: "/work/repo", mode: "build", kind: "code", updatedAt: Date.now() }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3:8b", models: ["qwen3:8b", "qwen2.5-coder:7b"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [],
  "_localcode/skills/list": () => ({ skills: [], cwd: null, trusted: false, skipped: [] }),
  "_localcode/skills/save": () => ({ path: "/home/.localcode/skills/x/SKILL.md" }),
  "_localcode/advent/install": (p: any) => ({ done: `Installed ${p.gift}.` }),
  "_localcode/advent/year": () => ({ year: 2026, commits: 0, days: 0, streak: 0, added: 0, removed: 0, files: 0, perDay: {}, month: 0, weekday: 0, projects: [] }),
  "_localcode/usage": () => ({ days: [day("2026-12-04", 100), day("2026-12-05", 300), day("2026-12-06", 150)] }),
  "_localcode/acceptEdits": (p: any) => ({ on: p.on === true }),
  "_localcode/subagents/list": () => ({ agents: subagents, skipped: [], folder: "/home/.localcode/agents" }),
  "_localcode/subagents/save": (p: any) => { const v = { ...p, source: "user", file: `/a/${p.name}.md` }; subagents = [...subagents, v]; return v; },
  "_localcode/subagents/delete": (p: any) => { subagents = subagents.filter((a) => a.name !== p.name); return {}; },
  "session/load": () => ({}),
});

const app = await import("../state/app");
const advent = await import("../state/advent");
const layout = await import("../state/layout");
const folded = await import("../state/collapsedAgents");
const themes = await import("../state/customThemes");
const { Advent } = await import("./advent/Advent");
const { Subagents } = await import("./Subagents");
const { UsageRing } = await import("./UsageRing");
const { AcceptEditsChip } = await import("./AcceptEdits");
const { ArrangeBar } = await import("./Arrange");

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => $$("button").find((b) => b.textContent?.trim() === text);
const callsOf = (method: string) => asked.filter((a) => a.method === method).map((a) => a.params);

beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  // Canvases draw nothing in jsdom; the games and pictures only need a context to exist.
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}) })) as never;
  localStorage.clear();
  await app.start();
});
beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  asked.length = 0;
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.useRealTimers();
});

describe("advent calendar", () => {
  it("opens the doors up to today, says when a closed one opens, and remembers what you opened", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 6, 12, 0));
    await act(async () => { render(<Advent />, root); });
    expect($$(".adv-gift")).toHaveLength(24);
    expect($$(".adv-gift.is-locked")).toHaveLength(18);
    expect($$(".adv-gift.is-today")).toHaveLength(1);
    await act(() => { $('.adv-gift[aria-label^="Door 7,"]')!.click(); });
    expect($(".g-tip")?.textContent).toBe("Opens on December 7");
    await act(() => { $('.adv-gift[aria-label^="Door 2,"]')!.click(); });
    await flush();
    expect(advent.openedDoors.value).toContain(2);
    expect(JSON.parse(localStorage.getItem("localcode.advent.opened")!)).toContain(2);
    expect($("#adv-dlg-title")?.textContent).toBe("commit-message");
  });

  it("adds a skill to yours, installs a setting through the agent after you asked, and puts a theme on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 6, 12, 0));
    await act(async () => { render(<Advent />, root); });
    await act(() => { $('.adv-gift[aria-label^="Door 2,"]')!.click(); });
    await flush();
    await act(async () => { button("Add to my skills")!.click(); });
    await flush();
    expect(callsOf("_localcode/skills/save")[0]).toMatchObject({ name: "commit-message", scope: "user", overwrite: false });
    expect($(".adv-out")?.textContent).toMatch(/Added/);

    await act(async () => { button("Door 3")!.click(); });
    await flush();
    await act(async () => { button("Add and use it")!.click(); });
    expect(themes.customThemes.value.map((t) => t.name)).toContain("Mulled Wine");

    await act(async () => { button("Door 4")!.click(); });
    await flush();
    await act(async () => { button("Install")!.click(); });
    await flush();
    expect(callsOf("_localcode/advent/install")).toEqual([{ gift: "permissions-safe", confirmed: true }]);
  });
});

describe("subagents in the app", () => {
  it("lists them, makes a new one with only looking allowed, and deletes your own", async () => {
    subagents = [{ name: "explore", description: "Read-only search", tools: "look", source: "builtin" }];
    await act(async () => { render(<Subagents cwd={null} />, root); });
    await flush();
    expect($$(".skill-name").map((n) => n.textContent)).toEqual(["explore"]);
    await act(() => { button("New subagent")!.click(); });
    const name = $<HTMLInputElement>(".subagents input.set-input")!;
    const [what, how] = $$(".subagents textarea") as HTMLTextAreaElement[];
    await act(() => {
      name.value = "reviewer"; name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      what.value = "Reviews a change"; what.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      how.value = "Read the diff and report bugs."; how.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { button("Save")!.click(); });
    await flush();
    expect(callsOf("_localcode/subagents/save")[0]).toMatchObject({ name: "reviewer", description: "Reviews a change", tools: "look", prompt: "Read the diff and report bugs.", overwrite: false });
    expect($$(".skill-name").map((n) => n.textContent)).toEqual(["explore", "reviewer"]);

    await act(() => { button("Edit")!.click(); });
    await act(() => { button("Delete")!.click(); });
    await act(async () => { $$(".skill-actions .danger").at(-1)!.click(); });
    await flush();
    expect(callsOf("_localcode/subagents/delete")).toEqual([{ name: "reviewer" }]);
    expect($$(".skill-name").map((n) => n.textContent)).toEqual(["explore"]);
  });
});

describe("usage ring", () => {
  it("fills against your usual day and opens today, the week and the month", async () => {
    await act(async () => { render(<UsageRing openUsage={() => {}} />, root); });
    await flush();
    const b = $(".ring-button")!;
    expect(b.getAttribute("aria-label")).toMatch(/75% of your usual day/);
    await act(() => { b.click(); });
    await flush();
    expect($$(".ring-row-head > span:first-child").map((s) => s.textContent)).toEqual(["Today", "Last 7 days", "Last 30 days"]);
  });
});

describe("accept edits", () => {
  it("asks the agent per chat and lights up while on", async () => {
    await act(async () => { render(<AcceptEditsChip chatId="c_a" />, root); });
    await flush();
    expect(callsOf("_localcode/acceptEdits")[0]).toEqual({ sessionId: "c_a" });
    await act(async () => { $(".accept-chip")!.click(); });
    await flush();
    expect(callsOf("_localcode/acceptEdits").at(-1)).toEqual({ sessionId: "c_a", on: true });
    expect($(".accept-chip")!.classList.contains("is-on")).toBe(true);
    expect($(".accept-chip")!.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("arranging the window", () => {
  it("docks a panel with the bar's buttons, switches to free, resets, and closes on Escape", async () => {
    layout.resetLayout();
    layout.arranging.value = true;
    await act(async () => { render(<ArrangeBar />, root); });
    expect($(".arrange-bar")).not.toBeNull();
    await act(() => { $<HTMLButtonElement>('[aria-label="Sidebar on the right"]')!.click(); });
    expect(layout.layout.value.sidebar).toBe("right");
    expect(JSON.parse(localStorage.getItem("localcode.layout")!).sidebar).toBe("right");
    await act(() => { $$(".segment").find((s) => s.textContent === "Free")!.click(); });
    expect(layout.layout.value.mode).toBe("free");
    await act(() => { button("Reset")!.click(); });
    expect(layout.layout.value).toMatchObject({ mode: "snap", sidebar: "left", preview: "right" });
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(layout.arranging.value).toBe(false);
  });
});

describe("folding an agent's chats", () => {
  it("folds and unfolds by agent and keeps it", () => {
    folded.toggleAgentFold("claude");
    expect(folded.foldedAgents.value).toEqual(["claude"]);
    expect(JSON.parse(localStorage.getItem("localcode.foldedAgents")!)).toEqual(["claude"]);
    folded.toggleAgentFold("claude");
    expect(folded.foldedAgents.value).toEqual([]);
  });
});
