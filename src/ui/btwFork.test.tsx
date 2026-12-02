// @vitest-environment jsdom
// /btw and /fork: the side question's card over the chat (`_localcode/btw` with its streamed
// updates, paging, Escape, "Ask in the chat"), and forking a chat (`_localcode/chats/fork`) from a
// message, the sidebar's row menu and the composer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../state/chat";

/** The long and the middle dash, which UI texts never use. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const sent: Array<{ method: string; params: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      sent.push({ method: msg.method, params: msg.params });
      if (msg.id === undefined) return;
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

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
  "session/prompt": () => ({ stopReason: "end_turn" }),
  "_localcode/btw/cancel": () => ({}),
});

const app = await import("../state/app");
const btw = await import("../state/btw");
const fork = await import("../state/fork");
const keys = await import("../keys");
const { ChatView } = await import("./ChatView");
const { Sidebar } = await import("./Sidebar");

const realAnimate = Element.prototype.animate;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = vi.fn(() => ({ cancel() {}, finish() {}, finished: Promise.resolve(), playState: "finished", addEventListener() {} }) as unknown as Animation) as unknown as typeof Element.prototype.animate;
  localStorage.clear();
  await app.start();
});
afterAll(() => { Element.prototype.animate = realAnimate; });

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  sent.length = 0;
  btw.btwCards.value = new Map();
});
afterEach(() => {
  render(null, root);
  root.remove();
  delete handlers["_localcode/btw"];
  delete handlers["_localcode/chats/fork"];
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const notify = (method: string, params: unknown) => act(() => { lineCb(JSON.stringify({ jsonrpc: "2.0", method, params })); });

const ITEMS: Item[] = [
  { type: "user", id: "i0", text: "first" },
  { type: "assistant", id: "i1", text: "One.", thought: "" },
  { type: "user", id: "i2", text: "second" },
  { type: "assistant", id: "i3", text: "Two.", thought: "" },
];

async function show(id: string, over: Record<string, unknown> = {}) {
  app.page.value = "chat";
  app.chats.value = [{ id, title: "Fix the loader", cwd: "/p/api", mode: "build", kind: "code", updatedAt: 1, ...over }];
  app.chatState(id).value = { items: [...ITEMS], running: false, mode: "build" };
  app.activeId.value = id;
  await act(() => { render(<ChatView />, root); });
}

const field = () => root.querySelector<HTMLTextAreaElement>(".composer textarea")!;
const type = (text: string) => act(() => {
  field().value = text;
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const card = () => root.querySelector<HTMLElement>(".btw");
const calls = (method: string) => sent.filter((s) => s.method === method).map((s) => s.params);

describe("/btw parsing", () => {
  it("finds the question, cleans it, and leaves other text alone", () => {
    expect(btw.btwCommand("/btw why?")).toBe("why?");
    expect(btw.btwCommand("/btw")).toBe("");
    expect(btw.btwCommand("/btwx")).toBeNull();
    expect(btw.cleanQuestion("a\u001b[2Jb\u0007")).toBe("a[2Jb");
    expect(btw.cleanQuestion("x".repeat(5000))).toHaveLength(4000);
  });
});

describe("the side question card", () => {
  it("asks from the composer, streams the answer, and adds nothing to the chat", async () => {
    let answer!: (v: unknown) => void;
    handlers["_localcode/btw"] = () => new Promise((r) => { answer = r; });
    await show("s1");
    await type("/btw which file was it?");
    await enter();
    await flush();
    const [ask] = calls("_localcode/btw");
    expect(ask).toMatchObject({ sessionId: "s1", question: "which file was it?" });
    expect(card()?.textContent).toContain("which file was it?");
    expect(card()?.textContent).toContain("not kept in the chat");
    expect(card()?.classList.contains("is-asking")).toBe(true);
    // The composer is empty again and nothing went to the chat.
    expect(field().value).toBe("");
    expect(calls("session/prompt")).toEqual([]);

    await notify("_localcode/btw/update", { sessionId: "s1", id: ask.id, text: "It was **loader.ts**" });
    expect(card()?.querySelector(".btw-answer")?.textContent).toContain("It was loader.ts");
    // An update for another question, or a malformed one, changes nothing.
    await notify("_localcode/btw/update", { sessionId: "s1", id: "other", text: "wrong" });
    await notify("_localcode/btw/update", { sessionId: "s1", id: ask.id, text: 42 });
    expect(card()?.textContent).not.toContain("wrong");

    await act(async () => { answer({ id: ask.id, question: ask.question, answer: "It was loader.ts, line 40." }); });
    await flush();
    expect(card()?.textContent).toContain("line 40");
    expect(card()?.classList.contains("is-asking")).toBe(false);
    expect(app.chatState("s1").value.items).toEqual(ITEMS);
    expect(DASHES.test(card()!.textContent ?? "")).toBe(false);
  });

  it("pages through earlier side questions and asks a follow-up from its own field", async () => {
    let n = 0;
    handlers["_localcode/btw"] = (p: any) => ({ id: p.id, question: p.question, answer: `Answer ${++n}` });
    await show("s2");
    await type("/btw one?");
    await enter();
    await flush();
    const input = card()!.querySelector<HTMLInputElement>(".btw-field")!;
    await act(() => { input.value = "two?"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await flush();
    expect(calls("_localcode/btw").map((p) => p.question)).toEqual(["one?", "two?"]);
    expect(card()?.querySelector(".btw-count")?.textContent).toBe("2 of 2");
    expect(card()?.textContent).toContain("Answer 2");
    await act(() => { card()!.querySelector<HTMLButtonElement>("[aria-label='Earlier side question']")!.click(); });
    expect(card()?.querySelector(".btw-count")?.textContent).toBe("1 of 2");
    expect(card()?.textContent).toContain("Answer 1");
    // The arrow keys page too (the field is empty).
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(card()?.querySelector(".btw-count")?.textContent).toBe("2 of 2");
  });

  it("closes with Escape and stops an answer still coming; opens again with the shortcut", async () => {
    handlers["_localcode/btw"] = () => new Promise(() => {});
    await show("s3");
    await type("/btw slow?");
    await enter();
    await flush();
    const remove = keys.installShortcuts();
    try {
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await flush();
      expect(btw.btwOf("s3").open).toBe(false);
      expect(calls("_localcode/btw/cancel")).toEqual([{ sessionId: "s3" }]);
      // The task was not stopped by that Escape: nothing ran, and no cancel went to the chat.
      expect(calls("session/cancel")).toEqual([]);
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "B", ctrlKey: true, shiftKey: true, bubbles: true })); });
      expect(btw.btwOf("s3").open).toBe(true);
    } finally {
      remove();
    }
    expect(keys.shortcutOf(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, shiftKey: true }), false)).toBe("btw");
  });

  it("\"Ask in the chat\" sends the side question to the chat as a message", async () => {
    handlers["_localcode/btw"] = (p: any) => ({ id: p.id, question: p.question, answer: "Short answer." });
    await show("s4");
    await type("/btw worth a real answer?");
    await enter();
    await flush();
    await act(() => { card()!.querySelector<HTMLButtonElement>(".btw-into")!.click(); });
    await flush();
    expect(calls("session/prompt").map((p) => p.prompt[0].text)).toEqual(["worth a real answer?"]);
    expect(btw.btwOf("s4").open).toBe(false);
  });

  it("shows why it could not answer", async () => {
    handlers["_localcode/btw"] = () => { throw new Error("The model could not answer: connection refused"); };
    await show("s5");
    await type("/btw x?");
    await enter();
    await flush();
    expect(card()?.querySelector(".btw-note.is-error")?.textContent).toContain("connection refused");
  });

  it("is not offered in a chat with another agent: /btw goes to that agent", async () => {
    await show("s6", { agent: "claude" });
    await type("/btw hello");
    await enter();
    await flush();
    expect(calls("_localcode/btw")).toEqual([]);
    expect(card()).toBeNull();
    expect(root.querySelector(".fork-button")).toBeNull();
  });
});

describe("fork", () => {
  const made = (over: Record<string, unknown> = {}) => ({ id: "f1", title: "Fix the loader (fork)", cwd: "/p/api", mode: "build", kind: "code", updatedAt: 2, ...over });

  it("\"Fork from here\" copies up to that message and opens the copy", async () => {
    handlers["_localcode/chats/fork"] = () => made();
    await show("k1");
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".fork-button")];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute("aria-label")).toBe("Fork from here");
    await act(() => { buttons[1].click(); });
    await flush();
    expect(calls("_localcode/chats/fork")).toEqual([{ sessionId: "k1", turn: 1 }]);
    expect(app.chats.value.map((c) => c.id)).toEqual(["f1", "k1"]);
    expect(app.activeId.value).toBe("f1");
    expect(calls("session/load")[0]).toMatchObject({ sessionId: "f1" });
  });

  it("asks where the fork works when the chat is on a branch of its own", async () => {
    handlers["_localcode/chats/fork"] = (p: any) => made(p.worktree ? { worktree: { branch: "localcode/fix-fork", base: "main", project: "/p/api" } } : {});
    await show("k2", { worktree: { branch: "localcode/fix", base: "main", project: "/p/api" } });
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".fork-button")[0].click(); });
    const menu = document.querySelector<HTMLElement>(".fork-menu")!;
    expect(menu.textContent).toContain("localcode/fix");
    // The focus starts on Cancel, so Enter alone forks nothing.
    expect(document.activeElement?.textContent).toBe("Cancel");
    const onBranch = [...menu.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent === "Fork on a new branch")!;
    await act(() => { onBranch.click(); });
    await flush();
    expect(calls("_localcode/chats/fork")).toEqual([{ sessionId: "k2", turn: 0, worktree: true }]);
    expect(app.chats.value[0].worktree?.branch).toBe("localcode/fix-fork");
  });

  it("/fork and /branch in the composer; a refusal is said, nothing opens", async () => {
    handlers["_localcode/chats/fork"] = (p: any) => {
      if (p.turn === 4) throw new Error("There is no message 5 of yours in this chat.");
      return made();
    };
    await show("k3");
    await type("/fork 5");
    await enter();
    await flush();
    expect(calls("_localcode/chats/fork")).toEqual([{ sessionId: "k3", turn: 4 }]);
    expect(app.activeId.value).toBe("k3");
    await type("/branch");
    await enter();
    await flush();
    expect(calls("_localcode/chats/fork").at(-1)).toEqual({ sessionId: "k3" });
    expect(app.activeId.value).toBe("f1");
    expect(calls("session/prompt")).toEqual([]);
    expect(fork.forkCommand("/fork nonsense")).toHaveProperty("error");
    expect(fork.forkCommand("/fork 2 worktree")).toEqual({ message: 2, worktree: true });
  });

  it("is in the sidebar's row menu, for LocalCode chats only", async () => {
    handlers["_localcode/chats/fork"] = () => made();
    app.page.value = "chat";
    app.chats.value = [
      { id: "k4", title: "Mine", cwd: "/p/api", mode: "build", updatedAt: 3 },
      { id: "a1", title: "Claude's", cwd: "/p/api", mode: "build", updatedAt: 2, agent: "claude" },
    ];
    app.activeId.value = "k4";
    await act(() => { render(<Sidebar />, root); });
    const rowOf = (title: string) => [...root.querySelectorAll<HTMLElement>(".side-item")].find((r) => r.querySelector(".side-row-title")?.textContent === title);
    const open = async (title: string) => {
      const row = rowOf(title);
      if (!row) return null;
      await act(() => { row.querySelector<HTMLButtonElement>(".side-more")!.click(); });
      return root.querySelector<HTMLElement>(".row-menu");
    };
    const mine = await open("Mine");
    const item = [...mine!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "Fork")!;
    expect(item).toBeTruthy();
    await act(() => { item.click(); });
    await flush();
    expect(calls("_localcode/chats/fork")).toEqual([{ sessionId: "k4" }]);
    // Another agent's chat (in its own area) has no fork.
    expect(fork.canFork({ agent: "claude" })).toBe(false);
    expect(fork.canFork({})).toBe(true);
  });
});
