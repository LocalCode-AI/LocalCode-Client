// @vitest-environment jsdom
// "Rewind to here" on your messages: the question with the ways back, `_localcode/rewind`, and the
// chat cut back with the message in the composer again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RewindPreview, RewindResult } from "../acp/types";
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
      if (msg.id === undefined) return;
      sent.push({ method: msg.method, params: msg.params });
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
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const chat = await import("../state/chat");
const { ChatView } = await import("./ChatView");
const { rewindChoices, rewindNote } = await import("./RewindMenu");

beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  localStorage.clear();
  await app.start();
});

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  sent.length = 0;
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const ITEMS: Item[] = [
  { type: "user", id: "i0", text: "first" },
  { type: "assistant", id: "i1", text: "One.", thought: "" },
  { type: "user", id: "i2", text: "from bob", from: "bob" },
  { type: "assistant", id: "i3", text: "Hi bob.", thought: "" },
  { type: "user", id: "i4", text: "second" },
  { type: "assistant", id: "i5", text: "Two.", thought: "" },
];

async function show(id: string, items: Item[], agent?: "claude") {
  app.page.value = "chat";
  app.chats.value = [{ id, title: "Chat", cwd: "/p/api", mode: "build", kind: "code", updatedAt: 1, ...(agent ? { agent } : {}) }];
  app.chatState(id).value = { items, running: false, mode: "build" };
  app.activeId.value = id;
  await act(() => { render(<ChatView />, root); });
}

const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".rewind-button")];
const menu = () => document.querySelector<HTMLElement>(".rewind-menu");
const items = () => [...(menu()?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];

const preview = (over: Partial<RewindPreview> = {}): RewindPreview => ({
  turn: 1, text: "second", incomplete: false, tracked: true,
  files: [{ path: "src/a.ts", action: "restore", changed: false }, { path: "new.ts", action: "remove", changed: false }], ...over,
});

describe("Rewind to here", () => {
  it("is on your own messages only, and not in a chat with another agent", async () => {
    await show("c_rw000000001", ITEMS);
    expect(buttons()).toHaveLength(2);
    expect(buttons()[0].getAttribute("aria-label")).toBe("Rewind to here");
    // The other agent's message keeps its plain bubble.
    expect(root.querySelector(".user-from + .user-text")?.textContent).toBe("from bob");
    await show("a_claude000009", ITEMS, "claude");
    expect(buttons()).toHaveLength(0);
  });

  it("asks with the three ways back, names your changed files, and starts on Cancel", async () => {
    handlers["_localcode/rewind"] = (p) => (p.dryRun
      ? preview({ files: [{ path: "src/a.ts", action: "restore", changed: true }, { path: "new.ts", action: "remove", changed: false }] })
      : null);
    await show("c_rw000000002", ITEMS);
    await act(() => { buttons()[1].click(); });
    await flush();
    expect(sent.find((s) => s.method === "_localcode/rewind")!.params).toEqual({ sessionId: "c_rw000000002", turn: 1, mode: "all", dryRun: true });
    expect(menu()!.querySelector(".row-menu-ask")!.textContent).toBe("Rewind to here?");
    expect(items().map((b) => b.textContent)).toEqual(["Chat and files", "Chat only", "Files only", "Cancel"]);
    expect(items().map((b) => b.className)).toEqual(["danger", "", "danger", ""]);
    expect(menu()!.textContent).toContain("2 files go back to how they were before this message.");
    expect(menu()!.querySelector(".rewind-warn")!.textContent).toBe("You changed src/a.ts since the agent did. Going back loses those changes.");
    expect(document.activeElement?.textContent).toBe("Cancel");
    // Escape closes it, and nothing went back.
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await flush();
    // It leaves with its closing animation (jsdom never ends it).
    expect(menu() === null || menu()!.classList.contains("is-leaving")).toBe(true);
    expect(sent.filter((s) => s.method === "_localcode/rewind")).toHaveLength(1);
  });

  it("Chat and files: cuts the chat at the message and puts it back in the composer", async () => {
    const result: RewindResult = { turn: 1, text: "second", mode: "all", tracked: true, incomplete: false, files: [{ path: "src/a.ts", outcome: "restored" }] };
    handlers["_localcode/rewind"] = (p) => (p.dryRun ? preview() : result);
    await show("c_rw000000003", ITEMS);
    await act(() => { buttons()[1].click(); });
    await flush();
    await act(() => { items()[0].click(); });
    await flush();
    expect(sent.filter((s) => s.method === "_localcode/rewind").at(-1)!.params).toEqual({ sessionId: "c_rw000000003", turn: 1, mode: "all", overwrite: true });
    expect(app.chatState("c_rw000000003").value.items.map((i) => i.id)).toEqual(["i0", "i1", "i2", "i3"]);
    expect(root.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("second");
    expect(ui.statusNote.value).toBe("Rewound. 1 file went back.");
  });

  it("offers the chat alone when no file changed since, and Files only keeps the chat", async () => {
    handlers["_localcode/rewind"] = (p) => (p.dryRun ? preview({ files: [] }) : null);
    await show("c_rw000000004", ITEMS);
    await act(() => { buttons()[0].click(); });
    await flush();
    expect(items().map((b) => b.textContent)).toEqual(["Rewind chat", "Cancel"]);
    expect(menu()!.textContent).toContain("No files changed since this message.");

    handlers["_localcode/rewind"] = (p) => (p.dryRun ? preview() : { turn: 1, text: "second", mode: "files", tracked: true, incomplete: false, files: [{ path: "new.ts", outcome: "removed" }] });
    await show("c_rw000000005", ITEMS);
    await act(() => { buttons()[1].click(); });
    await flush();
    await act(() => { items()[2].click(); });
    await flush();
    expect(app.chatState("c_rw000000005").value.items).toHaveLength(6);
    expect(ui.statusNote.value).toBe("1 file went back.");
  });

  it("a refusal leaves the chat as it was and says why", async () => {
    handlers["_localcode/rewind"] = (p) => { if (p.dryRun) return preview(); throw new Error("Stop the running task first."); };
    await show("c_rw000000006", ITEMS);
    await act(() => { buttons()[1].click(); });
    await flush();
    await act(() => { items()[1].click(); });
    await flush();
    expect(app.chatState("c_rw000000006").value.items).toHaveLength(6);
    expect(ui.statusNote.value).toBe("Stop the running task first.");
  });

  it("is hidden while a turn runs", async () => {
    await show("c_rw000000007", ITEMS);
    app.chatState("c_rw000000007").value = { ...app.chatState("c_rw000000007").value, running: true };
    await flush();
    expect(root.querySelector(".column")!.classList.contains("is-running")).toBe(true);
    expect(await app.rewindTo("c_rw000000007", 0, "chat", true)).toBe("Stop the running task first.");
  });
});

describe("rewind state", () => {
  it("keeps two replayed messages of yours apart and numbers them", () => {
    let s = chat.emptyChat();
    for (const [text, turn] of [["one", 0], ["two", 1]] as const) {
      s = chat.applyUpdate(s, { sessionUpdate: "user_message_chunk", content: { type: "text", text }, _meta: { localcode: { turn } } });
    }
    expect(s.items).toEqual([{ type: "user", id: "i0", text: "one", turn: 0 }, { type: "user", id: "i1", text: "two", turn: 1 }]);
    // Chunks without a number still join, as other agents stream them.
    s = chat.applyUpdate(chat.emptyChat(), { sessionUpdate: "user_message_chunk", content: { type: "text", text: "a" } });
    s = chat.applyUpdate(s, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "b" } });
    expect(s.items).toEqual([{ type: "user", id: "i0", text: "ab" }]);
  });

  it("numbers only your messages and cuts at one", () => {
    const s = { items: ITEMS, running: false, mode: "build" };
    expect(chat.ownTurn(ITEMS, "i4")).toBe(1);
    expect(chat.ownTurn(ITEMS, "i2")).toBe(-1);
    expect(chat.ownTurn(ITEMS, "i1")).toBe(-1);
    expect(chat.cutAtOwnTurn(s, 1).items.map((i) => i.id)).toEqual(["i0", "i1", "i2", "i3"]);
    expect(chat.cutAtOwnTurn(s, 0).items).toEqual([]);
    expect(chat.cutAtOwnTurn(s, 5)).toBe(s);
  });

  it("says what happened in a line without dashes", () => {
    const r = (over: Partial<RewindResult>): RewindResult => ({ turn: 0, text: "", mode: "all", tracked: true, incomplete: false, files: [], ...over });
    const notes = [
      rewindNote(r({ files: [{ path: "a", outcome: "restored" }, { path: "b", outcome: "removed" }] })),
      rewindNote(r({ mode: "chat" })),
      rewindNote(r({ files: [{ path: "a", outcome: "failed", error: "EPERM" }] })),
      rewindNote(r({ mode: "files", files: [{ path: "a", outcome: "kept" }] })),
    ];
    expect(notes).toEqual(["Rewound. 2 files went back.", "Rewound.", "Rewound. 1 file could not be restored.", "Kept 1 file you changed."]);
    for (const n of notes) expect(n).not.toMatch(DASHES);
    expect(rewindChoices(preview({ tracked: false, files: [] })).modes).toEqual(["chat"]);
  });
});
