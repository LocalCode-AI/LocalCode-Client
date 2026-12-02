// @vitest-environment jsdom
// The overview's data: where each chat stands, its newest step, its to-dos, a quick answer, the groups.
import { describe, expect, it, vi } from "vitest";
import type { ChatSummary, PermissionOption } from "../acp/types";
import type { Item } from "./chat";

vi.mock("../acp/transport", () => ({
  createTransport: () => ({ send() {}, onLine() {}, onStderr() {}, onExit() {}, restart: async () => {}, flush: async () => {} }),
  onAppClosing: () => {},
}));

const ov = await import("./overview");
type TileState = import("./overview").TileState;

const NOW = 10 * 24 * 3_600_000;
const summary = (id: string, extra: Partial<ChatSummary> & Record<string, unknown> = {}): ChatSummary =>
  ({ id, title: id.toUpperCase(), cwd: "/work/repo", mode: "build", kind: "code", updatedAt: NOW - 60_000, ...extra }) as ChatSummary;
const tool = (id: string, title: string, extra: Record<string, unknown> = {}): Item => ({ type: "tool", id, title, kind: "edit", status: "pending", output: "", ...extra }) as Item;
const opts: PermissionOption[] = [
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "yes", name: "Allow", kind: "allow_once" },
  { optionId: "no", name: "Deny", kind: "reject_once" },
  { optionId: "never", name: "Never", kind: "reject_always" },
];

describe("a chat's line", () => {
  it("takes the newest step, an answer's first line, a note or your message, on one clean line", () => {
    expect(ov.lastStep([])).toBeNull();
    expect(ov.lastStep([tool("t1", "Edit src/app.ts")])).toBe("Edit src/app.ts");
    expect(ov.lastStep([tool("t1", "Read"), { type: "assistant", id: "a", text: "\n## Done\nall good", thought: "" }])).toBe("Done");
    expect(ov.lastStep([{ type: "assistant", id: "a", text: "```ts\nconst x = 1;", thought: "" }])).toBe("const x = 1;");
    expect(ov.lastStep([{ type: "assistant", id: "a", text: "", thought: "hmm" }])).toBe("Thinking");
    expect(ov.lastStep([{ type: "assistant", id: "a", text: "The `loadConfig` call is **wrong**", thought: "" }])).toBe("The loadConfig call is wrong");
    expect(ov.lastStep([{ type: "notice", id: "n", text: "The model server did not answer.", tone: "error" }])).toBe("The model server did not answer.");
    expect(ov.lastStep([{ type: "user", id: "u", text: "fix the tests\nplease" }])).toBe("You: fix the tests please");
    // A plan is not a step: the one before it is.
    expect(ov.lastStep([tool("t1", "Run npm test"), { type: "plan", id: "p", entries: [] }])).toBe("Run npm test");
  });

  it("drops control characters from another program and cuts a long line", () => {
    expect(ov.oneLine("\u001b[31mred\u001b[0m  text\u0007")).toBe("[31mred [0m text");
    const long = ov.oneLine("x".repeat(500));
    expect(long.length).toBe(ov.STEP_MAX);
    expect(long.endsWith("…")).toBe(true);
  });

  it("counts the newest to-do list's done entries", () => {
    const plan = (done: number, open: number): Item => ({
      type: "plan", id: `p${done}`,
      entries: [...Array(done).fill({ content: "a", status: "completed", priority: "medium" }), ...Array(open).fill({ content: "b", status: "pending", priority: "medium" })],
    }) as Item;
    expect(ov.todoProgress([])).toBeNull();
    expect(ov.todoProgress([plan(1, 3), tool("t", "x"), plan(2, 2)])).toEqual({ done: 2, total: 4 });
    expect(ov.todoProgress([plan(0, 0)])).toBeNull();
  });
});

describe("where a chat stands", () => {
  const s = (extra: Partial<{ running: boolean; permission: { toolCallId: string; options: PermissionOption[] }; items: Item[] }> = {}) => ({ running: false, items: [], ...extra });

  it("waits before it works, and is done or failed for a while after its last change, then idle", () => {
    expect(ov.tileState(summary("a"), s({ running: true, permission: { toolCallId: "t", options: opts } }), NOW)).toBe("waiting");
    expect(ov.tileState(summary("a"), s({ running: true }), NOW)).toBe("running");
    expect(ov.tileState(summary("a"), s(), NOW)).toBe("done");
    expect(ov.tileState(summary("a"), s({ items: [{ type: "notice", id: "n", text: "boom", tone: "error" }] }), NOW)).toBe("failed");
    expect(ov.tileState(summary("a", { updatedAt: NOW - ov.RECENT_MS - 1 }), s(), NOW)).toBe("idle");
    expect(ov.tileState(summary("a"), undefined, NOW)).toBe("done");
  });

  it("takes the chat list's word for a chat this window has not loaded, and shows a thread that waits for a place as queued", () => {
    expect(ov.tileState(summary("a", { running: true }), s(), NOW)).toBe("running");
    expect(ov.tileState(summary("a", { waiting: true }), s(), NOW)).toBe("waiting");
    // This window's own state of a loaded chat wins over the list's older word.
    expect(ov.tileState(summary("a", { waiting: true }), s({ running: true }), NOW)).toBe("running");
    const queued = summary("t", { thread: { coordinator: "co", index: 3, status: "queued", title: "Third" }, updatedAt: 0 });
    expect(ov.tileState(queued, s(), NOW)).toBe("queued");
    expect(ov.overviewGroups([summary("r"), queued], (c) => (c.id === "r" ? "running" : "queued"))[0].items.map((x) => x.state)).toEqual(["running", "queued"]);
  });

  it("offers only Allow and Deny once as a quick answer, never always, and none for a dangerous step", () => {
    const items = [tool("t1", "Edit a.ts")];
    expect(ov.quickAsk(s({ items }))).toBeNull();
    const q = ov.quickAsk(s({ items, permission: { toolCallId: "t1", options: opts } }))!;
    expect(q.title).toBe("Edit a.ts");
    expect(q.allow?.optionId).toBe("yes");
    expect(q.deny?.optionId).toBe("no");
    const risky = ov.quickAsk(s({ items: [tool("t1", "rm -rf build", { dangerous: true })], permission: { toolCallId: "t1", options: opts } }))!;
    expect(risky.allow).toBeNull();
    expect(risky.deny).toBeNull();
    // An agent that only offers "always" gets no quick answer either.
    const onlyAlways = ov.quickAsk(s({ items, permission: { toolCallId: "t1", options: [opts[0], opts[3]] } }))!;
    expect([onlyAlways.allow, onlyAlways.deny]).toEqual([null, null]);
  });

  it("names who works in a chat and where", () => {
    expect(ov.whoOf(summary("a"), "qwen3")).toBe("qwen3");
    expect(ov.whoOf(summary("a"), null)).toBe("LocalCode");
    expect(ov.whoOf(summary("a", { agent: "claude" }), "qwen3")).toBe("Claude Code");
    expect(ov.whereOf(summary("a"))).toBe("repo");
    expect(ov.whereOf(summary("a", { cwd: "C:\\work\\wt\\x", worktree: { branch: "lc/x", base: "main", project: "C:\\work\\app" } }))).toBe("app");
    expect(ov.whereOf(summary("a", { kind: "chat", cwd: "" }))).toBeNull();
    expect(ov.age(NOW - 30_000, NOW)).toBe("now");
    expect(ov.age(NOW - 5 * 60_000, NOW)).toBe("5m");
    expect(ov.age(NOW - 3 * 3_600_000, NOW)).toBe("3h");
    expect(ov.age(NOW - 2 * 86_400_000, NOW)).toBe("2d");
  });
});

describe("the groups", () => {
  it("lists waiting, then working, then the newest done chats, and leaves idle ones out", () => {
    const list = [
      summary("d1", { updatedAt: NOW - 5 }), summary("r1", { updatedAt: NOW - 3 }), summary("w1"), summary("i1"),
      ...Array.from({ length: 10 }, (_, k) => summary(`d${k + 2}`, { updatedAt: NOW - 100 - k })),
    ];
    const state: Record<string, TileState> = { r1: "running", w1: "waiting", i1: "idle" };
    const groups = ov.overviewGroups(list, (c) => state[c.id] ?? "done");
    expect(groups.map((g) => [g.kind, g.name])).toEqual([["waiting", "Waiting for you"], ["running", "Working"], ["done", "Recently done"]]);
    expect(groups[2].items.length).toBe(ov.MAX_DONE);
    expect(groups[2].items[0].chat.id).toBe("d1");
    expect(groups.flatMap((g) => g.items).some((x) => x.chat.id === "i1")).toBe(false);
    expect(ov.overviewGroups(list, () => "idle")).toEqual([]);
  });

  it("puts a coordinator's threads under it, the coordinator first, while any of them is not idle", () => {
    const list = [
      summary("co", { title: "Big goal" }),
      summary("t1", { thread: { coordinator: "co", index: 1, status: "done", title: "One" } }),
      summary("t2", { coordinator: "co" }),
      summary("solo"),
      summary("lost", { thread: { coordinator: "gone", index: 1, status: "running", title: "Lost" } }),
    ];
    const state: Record<string, TileState> = { co: "idle", t1: "done", t2: "waiting", solo: "running", lost: "running" };
    const groups = ov.overviewGroups(list, (c) => state[c.id]);
    expect(groups[0]).toMatchObject({ kind: "threads", name: "Big goal", key: "threads:co" });
    // Waiting first among the threads.
    expect(groups[0].items.map((x) => x.chat.id)).toEqual(["co", "t2", "t1"]);
    // A thread whose coordinator the list does not know shows on its own.
    expect(groups.find((g) => g.kind === "running")!.items.map((x) => x.chat.id)).toEqual(["solo", "lost"]);
    // All idle: the group is gone, and none of them shows elsewhere.
    expect(ov.overviewGroups(list.slice(0, 3), () => "idle")).toEqual([]);
  });

  it("reads the coordinator from the chat list only when it names another chat", () => {
    expect(ov.coordinatorOf(summary("a"))).toBeNull();
    expect(ov.coordinatorOf(summary("a", { thread: { coordinator: "co", index: 2, status: "running", title: "x" } }))).toBe("co");
    expect(ov.coordinatorOf(summary("a", { coordinator: "co" }))).toBe("co");
    expect(ov.coordinatorOf(summary("a", { coordinator: "a" }))).toBeNull();
    expect(ov.coordinatorOf(summary("a", { thread: { coordinator: 7 } } as never))).toBeNull();
    expect(ov.coordinatorOf(summary("a", { thread: null } as never))).toBeNull();
  });
});
