// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, ChatChanges, ChatSummary } from "../acp/types";

// A fake agent for the changes calls: each test says how a method answers.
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
const sent: Array<{ text: string; queued: boolean }> = [];
vi.mock("../state/app", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/app")>();
  return {
    ...real,
    agentClient: () => fake,
    send: vi.fn(async (text: string, _a: unknown, onStart?: () => void) => { sent.push({ text, queued: false }); onStart?.(); return true; }),
    queueSend: vi.fn(async (_id: string, text: string, _a: unknown, onStart?: () => void) => { sent.push({ text, queued: true }); onStart?.(); return true; }),
  };
});

const app = await import("../state/app");
const { addNotice } = await import("../state/chat");
const ui = await import("../state/ui");
const ch = await import("../state/changes");
const { ChatView } = await import("./ChatView");
const { fileRows, draftFor } = await import("./Changes");

let root: HTMLDivElement;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.length = 0;
  sent.length = 0;
  for (const k of Object.keys(handlers)) delete handlers[k];
  handlers["_localcode/worktree/status"] = () => ({ available: false, cwd: "" });
  ch.changeCounts.value = new Map();
  ch.changesOf.value = new Map();
  ch.changesOpen.value = new Set();
  ch.drafts.value = new Map();
  ch.changesLayout.value = "unified";
  sessionStorage.clear();
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
});

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const click = (el: Element | null, init: MouseEventInit = {}) =>
  act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });
const show = async (chat: ChatSummary, said = true) => {
  app.chats.value = [chat];
  // A chat that has a turn in it (an empty one changed nothing and is not asked about).
  if (said && !app.chatState(chat.id).value.items.length) {
    const s = app.chatState(chat.id);
    s.value = addNotice(s.value, "earlier turn", "info");
  }
  ui.setAreaValue("code");
  app.activeId.value = chat.id;
  await act(() => { render(<ChatView />, root); });
  await flush();
};
const type = (el: HTMLTextAreaElement, text: string) => act(() => {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

const chat: ChatSummary = { id: "c1", title: "Fix the loader", cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1 };

const loader: ChangedFile = {
  path: "src/loader.ts", status: "modified", added: 2, removed: 1, hash: "a".repeat(64), hunkRevert: true,
  hunks: [
    { oldStart: 2, newStart: 2, oldLines: ["  retry = 1"], newLines: ["  retry = 3"], before: ["export const cfg = {"], after: ["}"] },
    { oldStart: 20, newStart: 20, oldLines: [], newLines: ["export const extra = true"], before: ["// end"], after: [] },
  ],
};
const added: ChangedFile = {
  path: "src/new.ts", status: "added", added: 1, removed: 0, hash: "b".repeat(64), hunkRevert: true,
  hunks: [{ oldStart: 1, newStart: 1, oldLines: [""], newLines: ["export {}", ""], before: [], after: [] }],
};
const list = (files: ChangedFile[]): ChatChanges => ({
  source: "chat", files, incomplete: false, truncated: false,
  added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0),
});

describe("the changes counter in the header", () => {
  it("shows +added −removed once the agent changed files, and opens the panel", async () => {
    handlers["_localcode/changes/summary"] = () => ({ files: 2, added: 3, removed: 1 });
    handlers["_localcode/changes/list"] = () => list([loader, added]);
    await show(chat);
    const count = root.querySelector<HTMLButtonElement>(".changes-count")!;
    expect(count.textContent).toBe("+3\u22121");
    expect(count.getAttribute("aria-label")).toBe("Changes: 2 files, 3 lines added, 1 removed");
    await click(count);
    await flush();
    expect(root.querySelector(".changes-panel")).not.toBeNull();
    expect(calls.map((c) => c.method)).toContain("_localcode/changes/list");
    expect([...root.querySelectorAll(".changes-file .branch-path")].map((e) => e.textContent)).toEqual(["src/loader.ts", "src/new.ts"]);
    // Kept for a reload of the page.
    expect(JSON.parse(sessionStorage.getItem("localcode.changes.open")!)).toEqual(["c1"]);
  });

  it("is not asked for in a chat with nothing in it yet", async () => {
    handlers["_localcode/changes/summary"] = () => ({ files: 1, added: 1, removed: 0 });
    await show({ ...chat, id: "fresh" }, false);
    expect(calls.some((c) => c.method.startsWith("_localcode/changes"))).toBe(false);
    expect(root.querySelector(".changes-count")).toBeNull();
  });

  it("stays away while nothing changed, and in chats with other agents", async () => {
    handlers["_localcode/changes/summary"] = () => ({ files: 0, added: 0, removed: 0 });
    await show(chat);
    expect(root.querySelector(".changes-count")).toBeNull();
    calls.length = 0;
    await show({ ...chat, id: "a1", agent: "claude" });
    expect(root.querySelector(".changes-count")).toBeNull();
    expect(calls.some((c) => c.method.startsWith("_localcode/changes"))).toBe(false);
  });

  it("asks again when a turn ends", async () => {
    let n = 0;
    handlers["_localcode/changes/summary"] = () => ({ files: 1, added: ++n, removed: 0 });
    await show(chat);
    expect(root.querySelector(".changes-count")!.textContent).toBe("+1\u22120");
    const s = app.chatState("c1");
    await act(() => { s.value = { ...s.value, running: true }; });
    await act(() => { s.value = { ...s.value, running: false }; });
    await flush();
    expect(root.querySelector(".changes-count")!.textContent).toBe("+2\u22120");
  });
});

describe("the changes panel", () => {
  const open = async (files: ChangedFile[] = [loader, added]) => {
    handlers["_localcode/changes/summary"] = () => ({ files: files.length, added: 3, removed: 1 });
    handlers["_localcode/changes/list"] = () => list(files);
    ch.changesOpen.value = new Set(["c1"]);
    await show(chat);
  };

  it("numbers each change and shows the lines with their numbers", async () => {
    await open([loader]);
    expect([...root.querySelectorAll(".changes-hunk-label")].map((e) => e.textContent)).toEqual(["Change 1, line 2", "Change 2, line 20"]);
    expect(root.querySelector(".diff-gap")!.textContent).toBe("15 unchanged lines");
    const nums = [...root.querySelectorAll(".changes-num")].map((b) => b.getAttribute("aria-label"));
    expect(nums).toContain("Comment on removed line 2");
    expect(nums).toContain("Comment on line 2");
  });

  it("picks a line, Shift picks a range, and the comment waits until it is sent as your message", async () => {
    await open([loader]);
    const num = (label: string) => [...root.querySelectorAll(".changes-num")].find((b) => b.getAttribute("aria-label") === label)!;
    // The new side of the context line 1 and the added line 2.
    await click(num("Comment on line 1"));
    await click(num("Comment on line 2"), { shiftKey: true });
    expect(root.querySelectorAll(".diff-line.is-picked")).toHaveLength(3);
    const area = root.querySelector<HTMLTextAreaElement>(".changes-form textarea")!;
    expect(root.querySelector(".changes-form label")!.textContent).toBe("Comment on lines 1 to 2");
    await type(area, "Why three retries?");
    await click([...root.querySelectorAll(".changes-form button")].find((b) => b.textContent === "Add comment")!);
    expect(ch.drafts.value.get("c1")).toEqual([{
      path: "src/loader.ts", side: "new", line: 1, end: 2, text: "Why three retries?",
      snippet: [" export const cfg = {", "-  retry = 1", "+  retry = 3"],
    }]);
    expect(root.querySelector(".changes-comment-text")!.textContent).toBe("Why three retries?");
    expect(JSON.parse(sessionStorage.getItem("localcode.changes.drafts")!).c1).toHaveLength(1);

    await click([...root.querySelectorAll(".changes-foot button")].find((b) => b.textContent === "Send to agent")!);
    await flush();
    expect(sent).toEqual([{ queued: false, text: [
      "Comments on your changes:",
      "",
      "src/loader.ts, lines 1 to 2:\n```\n export const cfg = {\n-  retry = 1\n+  retry = 3\n```\nWhy three retries?",
    ].join("\n") }]);
    expect(ch.drafts.value.get("c1")).toBeUndefined();
  });

  it("queues the comments while the agent works", async () => {
    await open([loader]);
    ch.addComment("c1", { path: "src/loader.ts", side: "old", line: 2, end: 2, snippet: ["-  retry = 1"], text: "Keep this" });
    const s = app.chatState("c1");
    await act(() => { s.value = { ...s.value, running: true }; });
    await click([...root.querySelectorAll(".changes-foot button")].find((b) => b.textContent === "Send to agent")!);
    await flush();
    expect(sent).toEqual([{ queued: true, text: expect.stringContaining("src/loader.ts, removed line 2:") }]);
    await act(() => { s.value = { ...s.value, running: false }; });
  });

  it("reverts a change after a Yes, with the hash the list gave; No does nothing", async () => {
    await open([loader]);
    handlers["_localcode/changes/revert"] = () => list([{ ...loader, hunks: [loader.hunks[0]], added: 1 }]);
    const revert = () => [...root.querySelectorAll(".changes-hunk-revert")][1];
    await click(revert());
    expect(root.querySelector(".changes-ask")!.textContent).toBe("Revert this change?");
    expect(document.activeElement?.textContent).toBe("No");
    await click([...root.querySelectorAll(".changes-confirm button")].find((b) => b.textContent === "No")!);
    expect(calls.some((c) => c.method === "_localcode/changes/revert")).toBe(false);

    await click(revert());
    await click([...root.querySelectorAll(".changes-confirm button")].find((b) => b.textContent === "Yes")!);
    await flush();
    expect(calls.find((c) => c.method === "_localcode/changes/revert")!.params).toEqual({ sessionId: "c1", path: "src/loader.ts", hash: "a".repeat(64), hunk: 1 });
    expect(root.querySelectorAll(".changes-hunk")).toHaveLength(1);
  });

  it("reverts a whole file; a refusal lands in the chat as an error and the list comes again", async () => {
    await open([added]);
    handlers["_localcode/changes/revert"] = () => { throw new Error("src/new.ts changed since you opened the changes. Look at it again before you revert."); };
    await click(root.querySelector(".changes-revert"));
    expect(root.querySelector(".changes-ask")!.textContent).toBe("Delete this new file?");
    await click([...root.querySelectorAll(".changes-confirm button")].find((b) => b.textContent === "Yes")!);
    await flush();
    expect(calls.find((c) => c.method === "_localcode/changes/revert")!.params).toEqual({ sessionId: "c1", path: "src/new.ts", hash: "b".repeat(64) });
    const errors = app.chatState("c1").value.items.filter((i) => i.type === "notice" && i.tone === "error").map((i) => (i as { text: string }).text);
    expect(errors).toEqual(["Could not revert src/new.ts: src/new.ts changed since you opened the changes. Look at it again before you revert."]);
    expect(calls.filter((c) => c.method === "_localcode/changes/list").length).toBeGreaterThanOrEqual(2);
  });

  it("does not offer a revert while a turn runs", async () => {
    await open([loader]);
    const s = app.chatState("c1");
    await act(() => { s.value = { ...s.value, running: true }; });
    expect(root.querySelector<HTMLButtonElement>(".changes-revert")!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>(".changes-hunk-revert")!.disabled).toBe(true);
    await act(() => { s.value = { ...s.value, running: false }; });
  });

  it("says so when nothing changed, and Esc closes it", async () => {
    await open([]);
    expect(root.querySelector(".changes-none")!.textContent).toBe("The agent changed no files in this chat yet.");
    await act(() => { root.querySelector(".changes-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush();
    expect(ch.changesOpen.value.has("c1")).toBe(false);
    expect(root.querySelector(".changes-panel")).toBeNull();
  });

  it("offers old and new side by side once the panel is wide enough, a removed line facing its new one", async () => {
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { width: this.classList.contains("changes-panel") ? 760 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
    try {
      await open([loader]);
      const seg = [...root.querySelectorAll(".changes-head .segment")];
      expect(seg.map((b) => b.textContent)).toEqual(["Unified", "Side by side"]);
      await click(seg[1]);
      expect(ch.changesLayout.value).toBe("split");
      expect(root.querySelector(".changes-diff.is-split")).not.toBeNull();
      const pair = [...root.querySelectorAll(".changes-pair")].find((p) => p.querySelector(".diff-del"))!;
      expect(pair.querySelector(".diff-del .diff-text")!.textContent).toBe("  retry = 1");
      expect(pair.querySelector(".diff-add .diff-text")!.textContent).toBe("  retry = 3");
    } finally {
      rect.mockRestore();
    }
  });

  it("names the branch for a chat on a branch of its own", async () => {
    handlers["_localcode/changes/summary"] = () => ({ files: 0, added: 0, removed: 0 });
    handlers["_localcode/changes/list"] = () => ({ ...list([]), source: "branch", branch: "localcode/fix", base: "main" });
    ch.changesOpen.value = new Set(["c1"]);
    await show(chat);
    expect(root.querySelector(".changes-what")!.textContent).toBe("on localcode/fix, against main");
    expect(root.querySelector(".changes-none")!.textContent).toBe("No changes on localcode/fix against main yet.");
  });
});

describe("after a reload of the page", () => {
  it("brings back the open panel and the comments not sent, and drops what does not look like a comment", () => {
    sessionStorage.setItem("localcode.changes.open", JSON.stringify(["c1", 4]));
    sessionStorage.setItem("localcode.changes.drafts", JSON.stringify({
      c1: [{ path: "a.ts", side: "new", line: 1, end: 1, snippet: ["+x"], text: "hm" }, { path: "a.ts", side: "both", line: 1 }],
      c2: "nonsense",
    }));
    sessionStorage.setItem("localcode.changes.layout", JSON.stringify("split"));
    ch.restoreChanges();
    expect([...ch.changesOpen.value]).toEqual(["c1"]);
    expect([...ch.drafts.value.keys()]).toEqual(["c1"]);
    expect(ch.drafts.value.get("c1")).toHaveLength(1);
    expect(ch.changesLayout.value).toBe("split");
  });
});

describe("rows and comments", () => {
  it("numbers the lines of a file across its changes, with a gap for unchanged lines between", () => {
    const rows = fileRows(loader);
    expect(rows.map((r) => r.kind)).toEqual(["hunk", "same", "del", "add", "same", "gap", "hunk", "same", "add"]);
    expect(rows.filter((r) => "i" in r).map((r) => (r as { i: number }).i)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("comments on removed lines only name them as removed", () => {
    const rows = fileRows(loader).filter((r): r is Extract<typeof r, { i: number }> => "i" in r);
    expect(draftFor("x", [rows[1]])).toEqual({ path: "x", side: "old", line: 2, end: 2, snippet: ["-  retry = 1"] });
    expect(ch.whereOf({ side: "old", line: 2, end: 4 })).toBe("removed lines 2 to 4");
  });

  it("fences a snippet that holds backticks with a longer fence", () => {
    expect(ch.commentsMessage([{ path: "a.md", side: "new", line: 1, end: 3, snippet: ["+```", "+x", "+```"], text: "ok" }]))
      .toBe("Comments on your changes:\n\na.md, lines 1 to 3:\n````\n+```\n+x\n+```\n````\nok");
  });
});
