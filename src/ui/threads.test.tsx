// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardView, ChatSummary, ThreadRecord } from "../acp/types";

// A fake agent for the thread calls: each test says how a method answers.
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
vi.mock("../state/app", async (importOriginal) => ({ ...(await importOriginal<typeof import("../state/app")>()), agentClient: () => fake }));

const app = await import("../state/app");
const T = await import("../state/threads");
const { ThreadBoard, boardHead } = await import("./ThreadBoard");

let root: HTMLDivElement;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.length = 0;
  for (const k of Object.keys(handlers)) delete handlers[k];
  T.boards.value = new Map();
  app.chats.value = [coordinator];
  app.booted.value = true;
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const click = (el: Element | null, init: MouseEventInit = {}) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });
const type = (el: Element | null, value: string) => act(() => {
  const f = el as HTMLInputElement;
  f.value = value;
  f.dispatchEvent(new Event("input", { bubbles: true }));
});

const coordinator: ChatSummary = { id: "c_coordinator", title: "Ship the parser", cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1 };
const thread = (index: number, status: ThreadRecord["status"], more: Partial<ThreadRecord> = {}): ThreadRecord => ({
  index, title: `Thread ${index}`, task: `task ${index}`, agent: "localcode", status, chatId: status === "queued" ? null : `c_thread${index}`, ...more,
});
const board = (more: Partial<BoardView> = {}): BoardView => ({
  coordinator: coordinator.id, goal: "Ship the parser with docs", cwd: coordinator.cwd, state: "running", paused: false, parallel: 1,
  plan: null, threads: [], agents: ["localcode", "claude", "codex", "gemini", "opencode"], ...more,
});

const show = async (b: BoardView) => {
  T.applyBoard(b);
  await act(() => { render(<ThreadBoard id={coordinator.id} />, root); });
  await flush();
};

describe("threads: the board's data", () => {
  it("puts a new thread's chat into the list before its first step, linked to its coordinator", () => {
    T.applyBoard(board({ threads: [thread(1, "running", { branch: "localcode/parser", base: "main" }), thread(2, "queued"), thread(3, "running", { agent: "claude", chatId: "a_claude1" })] }));
    const listed = (id: string) => app.chats.value.find((c) => c.id === id);
    expect(listed("c_thread1")).toMatchObject({ title: "Thread 1", kind: "code", thread: { coordinator: coordinator.id, index: 1, status: "running", title: "Thread 1" } })
    expect(listed("a_claude1")).toMatchObject({ agent: "claude", thread: { index: 3 } });
    // Not started yet: no chat.
    expect(app.chats.value).toHaveLength(3);
    // Its state is there, so the turn the agent starts for it shows as running.
    expect(app.chatStates.has("c_thread1")).toBe(true);
    expect(listed(coordinator.id)!.threads).toMatchObject({ total: 3, running: 2, queued: 1 });
    // The next board moves the links along.
    T.applyBoard(board({ threads: [thread(1, "done"), thread(2, "running"), thread(3, "waiting", { agent: "claude", chatId: "a_claude1" })] }));
    expect(listed("c_thread1")!.thread!.status).toBe("done");
    expect(listed("c_thread2")).toBeDefined();
    expect(listed(coordinator.id)!.threads).toMatchObject({ done: 1, running: 1, waiting: 1 });
  });

  it("adopts no chat before the first list of a reloaded page: it loads with its transcript when opened", () => {
    app.booted.value = false;
    T.applyBoard(board({ threads: [thread(1, "running")] }));
    expect(app.chats.value.some((c) => c.id === "c_thread1")).toBe(false);
    expect(T.boards.value.get(coordinator.id)!.threads).toHaveLength(1);
  });

  it("ignores what is not a board", () => {
    T.applyBoard(null);
    T.applyBoard({ coordinator: 1 });
    T.applyBoard({ coordinator: "x", threads: [{ index: 1, title: "t", status: "exploded" }] });
    expect(T.boards.value.size).toBe(0);
  });

  it("nests each coordinator's threads right under it in the sidebar", () => {
    const c = (id: string, link?: Partial<ChatSummary["thread"]>): ChatSummary => ({
      id, title: id, cwd: "x", mode: "build", updatedAt: 0, ...(link ? { thread: { coordinator: "co", index: 1, status: "done", title: id, ...link } } : {}),
    });
    const out = T.nestThreads([c("t2", { index: 2 }), c("other"), c("co"), c("t1", { index: 1 }), c("orphan", { coordinator: "gone" })]);
    expect(out.map((x) => `${x.nested ? "  " : ""}${x.chat.id}`)).toEqual(["other", "co", "  t1", "  t2", "orphan"]);
  });

  it("cleans a plan as you edit it: trimmed, no empty tasks, a title from the task", () => {
    expect(T.cleanPlan([
      { title: "  Parser  ", task: " Write it ", agent: "localcode" },
      { title: "", task: "   ", agent: "localcode" },
      { title: "", task: "Docs for it\nand more", agent: "claude" },
    ])).toEqual([{ title: "Parser", task: "Write it", agent: "localcode" }, { title: "Docs for it", task: "Docs for it\nand more", agent: "claude" }]);
  });
});

describe("threads: the card in the coordinator", () => {
  it("shows the proposed plan to change, and starts it as changed", async () => {
    handlers["_localcode/threads/start"] = (p) => board({ threads: p.threads.map((x: any, i: number) => ({ ...x, index: i + 1, status: "queued", chatId: null })) });
    await show(board({ state: "proposed", plan: [{ title: "Parser", task: "Write the parser", agent: "localcode" }, { title: "Docs", task: "Document it", agent: "localcode" }] }));
    expect(root.querySelector(".tb")!.className).toBe("tb is-proposed");
    expect(root.querySelector(".tb-count")!.textContent).toBe("Plan, 2 threads");
    const tasks = root.querySelectorAll<HTMLTextAreaElement>(".tb-plan-task");
    expect([...tasks].map((t) => t.value)).toEqual(["Write the parser", "Document it"]);
    await type(tasks[1], "Document the parser in README.md");
    // Codex for the second; then a third row, left empty, does not count.
    await act(() => {
      const sel = root.querySelectorAll<HTMLSelectElement>(".tb-select")[1];
      sel.value = "codex";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(root.querySelector(".tb-plan-hint")!.textContent).toBe("Codex works in your folder: no separate branch.");
    await click(root.querySelector(".tb-add"));
    expect(root.querySelectorAll(".tb-plan-row")).toHaveLength(3);
    const start = root.querySelector<HTMLButtonElement>(".tb-plan-actions .button-primary")!;
    expect(start.textContent).toBe("Start 2 threads");
    await click(start);
    await flush();
    expect(calls).toEqual([{ method: "_localcode/threads/start", params: { sessionId: coordinator.id, threads: [
      { title: "Parser", task: "Write the parser", agent: "localcode" },
      { title: "Docs", task: "Document the parser in README.md", agent: "codex" },
    ] } }]);
    expect(root.querySelector(".tb-plan")).toBeNull();
    expect(root.querySelectorAll(".tb-entry")).toHaveLength(2);
  });

  it("drops the plan, and a refusal shows in the coordinator's chat", async () => {
    handlers["_localcode/threads/drop"] = () => { throw { code: -32602, message: "This chat does not coordinate threads." }; };
    await show(board({ state: "proposed", plan: [{ title: "A", task: "a", agent: "localcode" }] }));
    await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Drop plan")!);
    await flush();
    expect(app.chatState(coordinator.id).value.items.at(-1)).toMatchObject({ type: "notice", tone: "error", text: "This chat does not coordinate threads." });
  });

  it("shows each thread's knot, branch, latest step and state, and opens it on click", async () => {
    await show(board({ threads: [
      thread(1, "running", { branch: "localcode/parser", base: "main", lastStep: "edit src/parser.ts" }),
      thread(2, "waiting"),
      thread(3, "done", { result: "Added docs.\nMore." }),
      thread(4, "failed", { error: "The model server did not answer." }),
      thread(5, "queued"),
    ] }));
    const rows = [...root.querySelectorAll(".tb-entry")];
    expect(rows.map((r) => r.className)).toEqual(["tb-entry is-running", "tb-entry is-waiting", "tb-entry is-done", "tb-entry is-failed", "tb-entry is-queued"]);
    expect(rows.map((r) => r.querySelector(".tb-status")!.textContent)).toEqual(["Running", "Waits for you", "Done", "Failed", "Queued"]);
    expect(rows.map((r) => r.querySelector(".tb-detail")?.textContent ?? null)).toEqual(["edit src/parser.ts", "Open it to answer", "Added docs.", "The model server did not answer.", null]);
    expect(rows[0].querySelector(".branch-name")!.textContent).toBe("localcode/parser");
    expect(root.querySelector(".tb-count")!.textContent).toBe("1 of 5 done");
    expect(root.querySelector(".tb-foot")!.textContent).toMatch(/^1 queued\. 1 at once; more need a model server/);
    // Queued: nothing to open yet.
    expect(rows[4].querySelector<HTMLButtonElement>(".tb-title")!.disabled).toBe(true);
    app.chats.value = [...app.chats.value];
    await click(rows[1].querySelector(".tb-title"));
    expect(app.activeId.value).toBe("c_thread2");
  });

  it("stops one thread or all of them, and resumes a paused line", async () => {
    handlers["_localcode/threads/cancel"] = () => board({ threads: [thread(1, "cancelled"), thread(2, "cancelled")] });
    handlers["_localcode/threads/resume"] = () => board({ threads: [thread(1, "running"), thread(2, "queued")] });
    await show(board({ state: "paused", paused: true, threads: [thread(1, "stopped"), thread(2, "queued")] }));
    expect(root.querySelector(".tb-foot")!.textContent).toBe("1 queued, waiting for you to resume. 1 at once.");
    await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Resume")!);
    await flush();
    expect(calls.at(-1)).toEqual({ method: "_localcode/threads/resume", params: { sessionId: coordinator.id } });
    await click(root.querySelector('[aria-label="Stop Thread 1"]'));
    await flush();
    expect(calls.at(-1)).toEqual({ method: "_localcode/threads/cancel", params: { sessionId: coordinator.id, thread: 1 } });
    T.applyBoard(board({ threads: [thread(1, "running"), thread(2, "queued")] }));
    await flush();
    await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Stop all")!);
    await flush();
    expect(calls.at(-1)).toEqual({ method: "_localcode/threads/cancel", params: { sessionId: coordinator.id } });
  });

  it("asks for the board of a coordinator opened after a restart, and shows nothing for other chats", async () => {
    handlers["_localcode/threads/get"] = () => board({ state: "done", threads: [thread(1, "done")] });
    app.chats.value = [{ ...coordinator, threads: { total: 1, running: 0, waiting: 0, queued: 0, done: 1, failed: 0, state: "done" } }];
    await act(() => { render(<ThreadBoard id={coordinator.id} />, root); });
    await flush();
    expect(calls).toEqual([{ method: "_localcode/threads/get", params: { sessionId: coordinator.id } }]);
    expect(root.querySelector(".tb")!.className).toBe("tb is-done");
    render(null, root);
    calls.length = 0;
    app.chats.value = [{ ...coordinator, id: "c_plain" }];
    await act(() => { render(<ThreadBoard id="c_plain" />, root); });
    await flush();
    expect(calls).toEqual([]);
    expect(root.querySelector(".tb")).toBeNull();
    expect(boardHead(board({ threads: [thread(1, "done"), thread(2, "running")] }))).toBe("1 of 2 done");
  });
});
