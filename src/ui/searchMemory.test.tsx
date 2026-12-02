// @vitest-environment jsdom
// The full text search in the sidebar and the palette (state/search.ts, SearchHits.tsx): hits with
// the found words marked, a click opens the chat at the place; and Settings > Agent > Memory, your
// notes for every project (state/memory.ts, Memory.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSearchHit, MemoryView } from "../acp/types";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const asked: Array<{ method: string; params: any }> = [];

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

const update = (sessionId: string, u: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } }));
const text = (kind: string, t: string) => ({ sessionUpdate: kind, content: { type: "text", text: t } });

const HIT: ChatSearchHit = {
  id: "c_b", title: "Build setup", cwd: "/work/tools", kind: "code", updatedAt: Date.now() - 1000, where: "message", role: "assistant",
  snippet: "…we should move to pnpm workspaces now", marks: [[19, 23]], anchor: "move to pnpm workspaces", nth: 0, matches: 1,
};
let hits: ChatSearchHit[] = [HIT];
let notes: string[] = [];
const view = (): MemoryView => ({ file: "~/.localcode/LOCALCODE.md", path: "/home/me/.localcode/LOCALCODE.md", exists: notes.length > 0, notes: [...notes], otherLines: 0, chars: 10, limit: 12000 });

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [
    { id: "c_a", title: "Alpha", cwd: "/work/repo", mode: "build", kind: "code", updatedAt: Date.now() },
    { id: "c_b", title: "Build setup", cwd: "/work/tools", mode: "build", kind: "code", updatedAt: Date.now() - 1000 },
  ],
  "_localcode/settings/get": () => ({
    groups: ["Agent"],
    settings: [{ id: "memory", group: "Agent", label: "memory", hint: "Your notes for every project. Enter shows them", kind: "action", value: "none" }],
  }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3", models: ["qwen3"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [],
  "session/load": (p: any) => {
    if (p.sessionId === "c_b") {
      update("c_b", text("user_message_chunk", "which package manager?"));
      update("c_b", text("agent_message_chunk", "I think we should move to pnpm workspaces now."));
    }
    return {};
  },
  "_localcode/chats/search": (p: any) => ({ query: p.query, terms: p.query.toLowerCase().split(/\s+/), hits, searched: 2, more: false }),
  "_localcode/memory/get": () => view(),
  "_localcode/memory/add": (p: any) => {
    if (!p.text.trim()) throw { code: -32602, message: "Nothing to remember." };
    notes.push(p.text.trim());
    return { ...view(), added: p.text.trim(), already: false };
  },
  "_localcode/memory/remove": (p: any) => {
    if (notes[p.index] !== p.note) throw { code: -32002, message: "That note has changed or is gone. The list now shows the file as it is." };
    notes.splice(p.index, 1);
    return view();
  },
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const search = await import("../state/search");
const mem = await import("../state/memory");
const tour = await import("../state/tour");
const { App } = await import("../App");

let root: HTMLDivElement;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  (globalThis as any).CSS ??= {};
  (globalThis as any).CSS.escape ??= (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`);
  localStorage.clear();
  await app.start();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  ui.sidebarOpen.value = true;
  asked.length = 0;
  hits = [HIT];
  notes = [];
  mem.memory.value = null;
  mem.memoryError.value = null;
  await app.openChat("c_a");
  tour.tourWanted.value = false;
  tour.tourOpen.value = false;
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.page.value = "chat";
  ui.paletteOpen.value = false;
});

const mount = () => act(() => { render(<App />, root); });
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
const type = (input: HTMLInputElement, value: string) => act(() => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const searches = () => asked.filter((a) => a.method === "_localcode/chats/search");

describe("searching inside the chats", () => {
  it("the sidebar shows the chats found by what was said, the words marked, under the title matches", async () => {
    await mount();
    await type($<HTMLInputElement>(".side-search input")!, "pnpm");
    await wait(search.SEARCH_WAIT_MS + 50);
    await settle();
    expect(searches().map((a) => a.params)).toEqual([{ query: "pnpm", limit: 20 }]);
    const found = $(".side-found")!;
    expect(found.querySelector(".side-group-name")!.textContent).toBe("In messages");
    const row = found.querySelector(".side-hit")!;
    expect(row.querySelector(".side-hit-title")!.textContent).toBe("Build setup");
    expect(row.querySelector(".side-hit-place")!.textContent).toBe("tools");
    expect(row.querySelector("mark.found-mark")!.textContent).toBe("pnpm");
    // A title match for "pnpm" there is none: the content hit is enough, no "No chats match".
    expect($(".side-none")).toBeNull();
  });

  it("a click opens the chat and goes to the place", async () => {
    await mount();
    await type($<HTMLInputElement>(".side-search input")!, "pnpm");
    await wait(search.SEARCH_WAIT_MS + 50);
    await settle();
    await act(() => { $(".side-hit")!.click(); });
    await settle();
    expect(app.activeId.value).toBe("c_b");
    // The transcript took the target once the message was there.
    expect(search.jumpTarget.value).toBeNull();
    expect($(`[data-item]`)).not.toBeNull();
  });

  it("two letters or fewer search only titles; a short pause between keys sends one search", async () => {
    await mount();
    const input = $<HTMLInputElement>(".side-search input")!;
    await type(input, "p");
    await type(input, "pn");
    await wait(search.SEARCH_WAIT_MS + 50);
    expect(searches()).toHaveLength(1);
    await type(input, "pnp");
    await type(input, "pnpm");
    await wait(search.SEARCH_WAIT_MS + 50);
    expect(searches().map((a) => a.params.query)).toEqual(["pn", "pnpm"]);
  });

  it("the palette lists the hits as their own section, with the line and its marks", async () => {
    await mount();
    await act(() => { ui.paletteOpen.value = true; });
    await settle();
    const input = root.querySelector<HTMLInputElement>(".palette-search input") ?? document.querySelector<HTMLInputElement>(".palette-search input")!;
    await type(input, "pnpm");
    await wait(search.SEARCH_WAIT_MS + 50);
    await settle();
    const all = [...document.querySelectorAll<HTMLElement>(".palette .picker-section")].map((s) => s.textContent);
    expect(all).toContain("In messages");
    const item = [...document.querySelectorAll<HTMLElement>(".palette .picker-item.has-snippet")][0];
    expect(item.querySelector(".picker-label")!.textContent).toBe("Build setup");
    expect(item.querySelector(".picker-snippet mark")!.textContent).toBe("pnpm");
    await act(() => { item.click(); });
    await settle();
    expect(app.activeId.value).toBe("c_b");
    expect(ui.paletteOpen.value).toBe(false);
  });

  it("an agent without the search keeps the title filter and says why there are no hits", async () => {
    const saved = handlers["_localcode/chats/search"];
    delete handlers["_localcode/chats/search"];
    try {
      await mount();
      await type($<HTMLInputElement>(".side-search input")!, "zebra");
      await wait(search.SEARCH_WAIT_MS + 50);
      await settle();
      expect($(".side-found-none")!.textContent).toBe(search.NO_SEARCH);
    } finally {
      handlers["_localcode/chats/search"] = saved;
    }
  });

  it("an answer that comes after a newer search is dropped", async () => {
    let release: () => void = () => {};
    const saved = handlers["_localcode/chats/search"];
    handlers["_localcode/chats/search"] = (p: any) => p.query === "old"
      ? new Promise((r) => { release = () => r({ query: "old", terms: ["old"], hits: [{ ...HIT, title: "Old" }], searched: 1, more: false }); })
      : saved(p);
    try {
      const first = search.searchChats("old");
      const second = await search.searchChats("pnpm");
      release();
      expect(await first).toBeNull();
      expect(second!.hits[0].title).toBe("Build setup");
    } finally {
      handlers["_localcode/chats/search"] = saved;
    }
  });
});

describe("Settings > Agent > Memory", () => {
  const openMemory = async () => {
    await mount();
    await act(() => { app.page.value = "settings"; });
    await settle();
    const agent = $$(".settings-tab").find((b) => b.textContent === "Agent");
    if (agent) await act(() => { agent.click(); });
    await settle();
    return $(`[data-setting="memory"]`)!;
  };

  it("lists the notes, adds one and removes one", async () => {
    notes = ["answer in German"];
    const row = await openMemory();
    expect(row.querySelector(".set-sub-name, .set-label")).not.toBeNull();
    expect([...row.querySelectorAll(".set-memory-text")].map((n) => n.textContent)).toEqual(["answer in German"]);
    expect(row.querySelector(".set-value")!.textContent).toBe("1 note");
    const input = row.querySelector<HTMLInputElement>(".set-memory-input")!;
    await type(input, "keep answers short");
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(notes).toEqual(["answer in German", "keep answers short"]);
    expect([...row.querySelectorAll(".set-memory-text")].map((n) => n.textContent)).toEqual(["answer in German", "keep answers short"]);
    expect(input.value).toBe("");
    await act(() => { row.querySelector<HTMLButtonElement>('[aria-label="Remove note: answer in German"]')!.click(); });
    await settle();
    expect(notes).toEqual(["keep answers short"]);
    expect(row.querySelector(".set-value")!.textContent).toBe("1 note");
  });

  it("says so when a note changed meanwhile, and shows the file as it is", async () => {
    notes = ["a", "b"];
    const row = await openMemory();
    notes = ["b"];
    await act(() => { row.querySelector<HTMLButtonElement>('[aria-label="Remove note: a"]')!.click(); });
    await settle();
    expect(row.querySelector(".set-error")!.textContent).toContain("changed or is gone");
    expect([...row.querySelectorAll(".set-memory-text")].map((n) => n.textContent)).toEqual(["b"]);
  });

  it("an empty list says what a note does", async () => {
    const row = await openMemory();
    expect(row.querySelector(".set-list-none")!.textContent).toBe("No notes yet. Each one goes with every task, in every project.");
    expect(row.querySelector(".set-value")!.textContent).toBe("None");
  });
});
