// @vitest-environment jsdom
// The overview page: tiles for the chats that work, wait or just finished, a quick answer to a
// question, and the ways in and out.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
/** Answers the app gave to requests from the agent (permission questions). */
const answers: Array<{ id: number; result: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined) { answers.push({ id: msg.id, result: msg.result }); return; }
      if (msg.id === undefined) return;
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

const now = Date.now();
const chat = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, cwd: "/work/repo", mode: "build", kind: "code", updatedAt: now - 120_000, ...extra });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [
    chat("c_a", "Alpha"),
    chat("c_b", "Beta", { worktree: { branch: "lc/beta", base: "main", project: "/work/repo" } }),
    chat("c_c", "Gamma", { agent: "claude" }),
    chat("c_old", "Old one", { updatedAt: now - 7 * 86_400_000 }),
  ],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3", models: ["qwen3"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [],
  "session/load": () => ({}),
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const { App } = await import("../App");

let root: HTMLDivElement;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
  await app.start();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  split.windowWidth.value = 1400;
  split.windowHeight.value = 900;
  ui.sidebarOpen.value = true;
  await app.openChat("c_a");
  for (const id of ["c_a", "c_b", "c_c"]) app.chatState(id).value = { items: [], running: false, mode: "build" };
  app.page.value = "overview";
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
});

const mount = () => act(() => { render(<App />, root); });
const tiles = () => [...root.querySelectorAll<HTMLElement>(".ov-tile")];
const tileOf = (id: string) => root.querySelector<HTMLElement>(`.ov-tile[data-chat="${id}"]`)!;
const groups = () => [...root.querySelectorAll(".ov-group-name")].map((g) => g.textContent);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const ask = (id: number, sessionId: string, extra: Record<string, unknown> = {}) => lineCb(JSON.stringify({
  jsonrpc: "2.0", id, method: "session/request_permission",
  params: {
    sessionId, toolCall: { toolCallId: `t${id}`, title: `Edit ${sessionId}.ts`, kind: "edit", ...extra },
    options: [
      { optionId: "always", name: "Always allow", kind: "allow_always" },
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  },
}));

describe("the overview", () => {
  it("shows the chats that wait, work and just finished as tiles, with who, where, the newest step and the to-dos", async () => {
    app.chatState("c_a").value = {
      mode: "build", running: true,
      items: [
        { type: "plan", id: "i0", entries: [{ content: "a", status: "completed", priority: "medium" }, { content: "b", status: "in_progress", priority: "medium" }, { content: "c", status: "pending", priority: "medium" }] },
        { type: "tool", id: "i1", title: "Run npm test", kind: "execute", status: "in_progress", output: "" },
      ],
    };
    await mount();
    expect(root.querySelector(".chat-head h1")!.textContent).toBe("Overview");
    expect(groups()).toEqual(["Working", "Recently done"]);
    expect(tiles().map((t) => t.dataset.chat)).toEqual(["c_a", "c_b", "c_c"]);
    const a = tileOf("c_a");
    expect(a.querySelector(".ov-knot.is-running")).not.toBeNull();
    expect(a.querySelector(".ov-meta")!.textContent).toBe("qwen3repo");
    expect([...a.querySelectorAll(".ov-meta > span")].map((s) => s.textContent)).toEqual(["qwen3", "repo"]);
    expect(a.querySelector(".ov-step")!.textContent).toBe("Run npm test");
    expect(a.querySelector(".ov-todos")!.textContent).toBe("1 of 3 to-dos");
    expect((a.querySelector(".ov-bar-fill") as HTMLElement).style.transform).toMatch(/^scaleX\(0\.333/);
    expect([...tileOf("c_b").querySelectorAll(".ov-meta > span")].map((s) => s.textContent)).toEqual(["qwen3", "repo", "lc/beta"]);
    expect(tileOf("c_c").querySelector(".ov-meta > span")!.textContent).toBe("Claude Code");
    expect(tileOf("c_b").querySelector(".ov-age")!.textContent).toBe("2m");
    // A chat that last changed a week ago is not news.
    expect(tileOf("c_old")).toBeNull();
    expect(root.querySelector(".chat-head-folder")!.textContent).toBe("1 working");
  });

  it("follows the chats: a question moves its tile to the top, an answer from the tile goes back once only", async () => {
    await mount();
    answers.length = 0;
    const t0 = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(t0);
    await act(async () => { ask(801, "c_b"); await new Promise((r) => setTimeout(r, 0)); });
    expect(groups()[0]).toBe("Waiting for you");
    const b = tileOf("c_b");
    expect(b.querySelector(".ov-knot.is-waiting")).not.toBeNull();
    expect(b.querySelector(".ov-ask-title")!.textContent).toBe("Wants to Edit c_b.ts");
    const buttons = () => [...tileOf("c_b").querySelectorAll<HTMLButtonElement>(".ov-ask-actions button")];
    // Allow and Deny, the once-only answers: never "always" from here.
    expect(buttons().map((x) => x.textContent)).toEqual(["Allow", "Deny"]);
    // A press right as it appeared answers nothing.
    await act(() => { buttons()[0].disabled = false; buttons()[0].click(); });
    expect(answers).toEqual([]);
    clock.mockReturnValue(t0 + 500);
    await act(async () => { await new Promise((r) => setTimeout(r, 420)); });
    expect(buttons()[0].disabled).toBe(false);
    await act(async () => { buttons()[0].click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(answers.map((x) => x.id)).toEqual([801]);
    expect(answers[0].result.outcome).toEqual({ outcome: "selected", optionId: "allow" });
    expect(app.chatState("c_b").value.permission).toBeUndefined();
    expect(root.querySelector(".ov-ask")).toBeNull();
  });

  it("sends a dangerous step to its chat instead of answering it here", async () => {
    await mount();
    answers.length = 0;
    await act(async () => { ask(802, "c_a", { _meta: { localcode: { dangerous: true } } }); await new Promise((r) => setTimeout(r, 0)); });
    const a = tileOf("c_a");
    expect(a.querySelector(".ov-ask-actions")).toBeNull();
    expect(a.querySelector(".ov-ask-note")!.textContent).toBe("Open the chat to answer.");
    expect(answers).toEqual([]);
    app.answerPermission("deny");
  });

  it("answers a question from outside its chat only with an option it offered", () => {
    expect(app.answerPermissionIn("c_a", "allow")).toBe(false);
    ask(803, "c_c");
    return settle().then(() => {
      answers.length = 0;
      expect(app.answerPermissionIn("c_c", "made-up")).toBe(false);
      expect(app.chatState("c_c").value.permission).toBeDefined();
      expect(app.answerPermissionIn("c_c", "deny")).toBe(true);
      return settle();
    }).then(() => {
      expect(answers.map((x) => [x.id, x.result.outcome.optionId])).toEqual([[803, "deny"]]);
    });
  });

  it("opens a chat with a click, and beside the open one with Ctrl and a click", async () => {
    await mount();
    await act(() => { tileOf("c_b").querySelector<HTMLButtonElement>(".ov-open")!.click(); });
    await settle();
    expect(app.page.value).toBe("chat");
    expect(app.activeId.value).toBe("c_b");
    await act(() => { app.page.value = "overview"; split.windowWidth.value = 1400; });
    await act(() => { tileOf("c_c").querySelector<HTMLButtonElement>(".ov-open")!.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    await settle();
    expect(app.page.value).toBe("chat");
    expect(split.columns.value).toEqual(["c_b", "c_c"]);
    expect(app.activeId.value).toBe("c_c");
  });

  it("says so when nothing runs, and starts a chat from there", async () => {
    for (const id of ["c_a", "c_b", "c_c"]) app.chats.value = app.chats.value.map((c) => (c.id === id ? { ...c, updatedAt: now - 30 * 86_400_000 } : c));
    await mount();
    expect(tiles()).toEqual([]);
    expect(root.querySelector(".empty .empty-line")!.textContent).toBe("Nothing is running. Chats that work, wait for you or just finished show here.");
    expect(root.querySelector(".empty .example")!.textContent).toContain("New chat");
    app.chats.value = app.chats.value.map((c) => ({ ...c, updatedAt: c.id === "c_old" ? c.updatedAt : now - 120_000 }));
  });
});

describe("ways in and out", () => {
  it("opens and closes with Ctrl+Shift+O, closes with Escape and with its close button", async () => {
    // The app installs the window's shortcuts itself.
    {
      app.page.value = "chat";
      await mount();
      // The first start's tour takes the window's keys while it shows.
      const tour = await import("../state/tour");
      await act(() => { tour.closeTour(); });
      const press = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "O", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); };
      await act(press);
      expect(app.page.value).toBe("overview");
      expect(root.querySelector(".overview")).not.toBeNull();
      await act(press);
      expect(app.page.value).toBe("chat");
      await act(press);
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(app.page.value).toBe("chat");
      await act(press);
      await act(() => { root.querySelector<HTMLButtonElement>(".overview .chat-head [aria-label='Close overview']")!.click(); });
      expect(app.page.value).toBe("chat");
    }
  });

  it("has its place at the top of the sidebar under New chat, marked while it shows, and in the palette", async () => {
    await mount();
    const button = [...root.querySelectorAll<HTMLButtonElement>(".side-actions .side-action")].find((b) => b.textContent === "Overview")!;
    expect(button.classList.contains("is-active")).toBe(true);
    expect(button.getAttribute("aria-current")).toBe("page");
    await act(() => { button.click(); });
    expect(app.page.value).toBe("chat");
    await act(() => { ui.paletteOpen.value = true; });
    const labels = [...root.querySelectorAll(".palette [role=option]")].map((o) => o.textContent ?? "");
    expect(labels.some((l) => l.startsWith("Show overview"))).toBe(true);
    await act(() => { ui.paletteOpen.value = false; });
  });
});
