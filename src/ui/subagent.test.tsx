// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUpdate } from "../acp/types";
import { applyUpdate, emptyChat, endTurn, requestPermission, type ChatState, type Item } from "../state/chat";

const app = await import("../state/app");
const css = (await import("../styles/subagent.css?raw")).default as string;
const { ChatView } = await import("./ChatView");
const { splitSubagentSteps } = await import("./Subagent");

type ToolItem = Extract<Item, { type: "tool" }>;

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  if (typeof Element.prototype.animate !== "function") {
    Element.prototype.animate = vi.fn(() => ({ cancel() {}, addEventListener() {}, playState: "finished", finished: Promise.resolve(), effect: null }) as unknown as Animation);
  }
});

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.chatState("c").value = emptyChat();
});

/** What LocalCode sends for a subagent: its task call, then its own steps with _meta.localcode.parent. */
const task = (status: "in_progress" | "completed" | "failed" = "in_progress", output?: string): SessionUpdate[] => [
  { sessionUpdate: "tool_call", toolCallId: "t1", title: "agent explore: find the port", kind: "think", status: "in_progress", _meta: { localcode: { subagent: "explore" } } },
  ...(status === "in_progress" ? [] : [{
    sessionUpdate: "tool_call_update" as const, toolCallId: "t1", status, rawOutput: output ? { output } : { error: "failed" },
  }]),
];
const step = (id: string, title: string, status: "in_progress" | "completed" = "completed"): SessionUpdate[] => [
  { sessionUpdate: "tool_call", toolCallId: id, title, kind: "read", status: "in_progress", _meta: { localcode: { parent: "t1" } } },
  ...(status === "completed" ? [{ sessionUpdate: "tool_call_update" as const, toolCallId: id, status: "completed" as const }] : []),
];

function stateOf(updates: SessionUpdate[], running: boolean): ChatState {
  let s: ChatState = { ...emptyChat(), items: [{ type: "user", id: "u", text: "which port?" }] };
  for (const u of updates) s = applyUpdate(s, u);
  return { ...s, running };
}

async function show(s: ChatState): Promise<void> {
  app.page.value = "chat";
  app.chats.value = [{ id: "c", title: "Chat", cwd: "/p/api", mode: "build", updatedAt: 1 }];
  app.chatState("c").value = s;
  app.activeId.value = "c";
  await act(() => { render(<ChatView />, root); });
}

const topSteps = () => [...root.querySelectorAll(".turn .thread:not(.subagent-thread) > .step")].map((s) => s.className);
const branchSteps = () => [...root.querySelectorAll(".subagent-thread > .step .tool-title")].map((s) => s.textContent);
const row = () => root.querySelector<HTMLButtonElement>(".step-subagent > .tool-row")!;

describe("a subagent in the chat state", () => {
  it("keeps the task call's subagent and each step's parent", () => {
    const s = stateOf([...task(), ...step("s1", "read config.ts")], true);
    const [, t, s1] = s.items as ToolItem[];
    expect(t).toMatchObject({ id: "t1", subagent: "explore" });
    expect(t.parent).toBeUndefined();
    expect(s1).toMatchObject({ id: "s1", parent: "t1" });
  });

  it("takes only a short id as a parent, never the step itself, and a clean name", () => {
    const s = stateOf([
      { sessionUpdate: "tool_call", toolCallId: "a", title: "x", status: "in_progress", _meta: { localcode: { parent: "a" } } },
      { sessionUpdate: "tool_call", toolCallId: "b", title: "x", status: "in_progress", _meta: { localcode: { parent: "../../etc" + "x".repeat(200) } } },
      { sessionUpdate: "tool_call", toolCallId: "c", title: "x", status: "in_progress", _meta: { localcode: { parent: 7, subagent: "ev\u001b[31mil\nname" } } },
    ], true);
    const [, a, b, c] = s.items as ToolItem[];
    expect(a.parent).toBeUndefined();
    expect(b.parent).toBeUndefined();
    expect(c.parent).toBeUndefined();
    expect(c.subagent).toBe("ev [31mil name");
  });

  it("settles the subagent's open steps with the turn", () => {
    const s = endTurn(stateOf([...task(), ...step("s1", "read config.ts", "in_progress")], true));
    expect((s.items as ToolItem[]).slice(1).map((i) => i.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("splits a turn's steps into its own and each subagent's", () => {
    const s = stateOf([...task(), ...step("s1", "read a"), ...step("s2", "read b")], true);
    const { top, children } = splitSubagentSteps(s.items.slice(1));
    expect(top.map((i) => i.id)).toEqual(["t1"]);
    expect(children.get("t1")!.map((i) => i.id)).toEqual(["s1", "s2"]);
    // A step whose task call is not there stays on the turn's thread.
    expect(splitSubagentSteps(s.items.slice(2)).top.map((i) => i.id)).toEqual(["s1", "s2"]);
  });
});

describe("a subagent on the thread", () => {
  it("shows its steps on a branch of their own while it works, with live knots", async () => {
    await show(stateOf([...task(), ...step("s1", "read config.ts"), ...step("s2", "search \"port\"", "in_progress")], true));
    // Its steps are not the turn's: the turn's thread has the task call only.
    expect(topSteps()).toEqual(["step step-tool step-subagent knot-running is-open"]);
    expect(branchSteps()).toEqual(["read config.ts", "search \"port\""]);
    const knots = [...root.querySelectorAll(".subagent-thread > .step")].map((s) => s.className);
    expect(knots).toEqual(["step step-tool knot-done", "step step-tool knot-running"]);
    // A finished step's knot is quiet even inside the running task call (subagent.css).
    expect(css).toMatch(/\.subagent-thread \.knot-done > \.knot[^{]*\{ background: var\(--text-faint\); \}/);
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect(row().textContent).toContain("2 steps");
    expect(root.querySelector(".turn.is-live")).not.toBeNull();
  });

  it("folds the branch once it is done and shows the report; the row opens it again", async () => {
    await show(stateOf([{ sessionUpdate: "tool_call", toolCallId: "s0", title: "read other.ts", kind: "read", status: "completed" }, ...task("completed", "The port is 8080.\nIn config.ts line 1.\nMore.\nAnd more."), ...step("s1", "read config.ts")], false));
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".subagent-thread")).toBeNull();
    // The agent's own step stays on the turn's thread.
    expect(topSteps()).toEqual(["step step-tool knot-done", "step step-tool step-subagent knot-done"]);
    expect(root.querySelector(".subagent-report")!.textContent).toBe("The port is 8080.\nIn config.ts line 1.\nMore.");
    expect(root.querySelector(".step-subagent .status-mark.is-done")).not.toBeNull();
    await act(() => row().click());
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect(branchSteps()).toEqual(["read config.ts"]);
    expect(root.querySelector(".subagent-report-full")!.textContent).toContain("And more.");
  });

  it("opens the branch when one of its steps asks, with the card marked as the subagent's", async () => {
    let s = stateOf([...task(), ...step("s1", "read config.ts")], true);
    s = applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "s2", title: "write notes.txt", kind: "edit", status: "pending", _meta: { localcode: { parent: "t1", subagent: "general", reason: "Write file: notes.txt" } } });
    s = requestPermission(s, { sessionId: "c", toolCall: { toolCallId: "s2", title: "write notes.txt" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
    await show(s);
    const waiting = root.querySelector(".subagent-thread .knot-waiting")!;
    expect(waiting).not.toBeNull();
    expect(waiting.querySelector(".permission-from")!.textContent).toBe("Asked by the general subagent");
    // Only one card on the page, on the subagent's step.
    expect(root.querySelectorAll(".permission")).toHaveLength(1);
  });
});
