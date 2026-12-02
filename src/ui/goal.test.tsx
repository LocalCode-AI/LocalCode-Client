// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GoalView } from "../acp/types";

// The agent side is faked: what the card asks for is recorded.
const calls = vi.hoisted(() => ({
  paused: 0, resumed: 0, cleared: 0, loaded: [] as string[],
  edited: [] as Array<{ text?: string; budget?: unknown }>,
  answer: null as string | null,
  notes: [] as string[],
}));
vi.mock("../state/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/app")>()),
  noteInActiveChat: (text: string) => { calls.notes.push(text); },
}));
vi.mock("../state/goal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/goal")>()),
  loadGoal: async (id: string) => { calls.loaded.push(id); },
  pauseGoal: async () => { calls.paused++; return calls.answer; },
  resumeGoal: async () => { calls.resumed++; return calls.answer; },
  clearGoal: async () => { calls.cleared++; return calls.answer; },
  editGoal: async (_c: string, change: { text?: string; budget?: unknown }) => { calls.edited.push(change); return calls.answer; },
}));

const goals = await import("../state/goal");
const { applyUpdate, emptyChat } = await import("../state/chat");
const { GoalBar, goalDetail, moreBudget } = await import("./GoalBar");
const { UserMessage } = await import("./Message");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.paused = 0; calls.resumed = 0; calls.cleared = 0; calls.loaded.length = 0; calls.edited.length = 0; calls.notes.length = 0;
  calls.answer = null;
});
afterEach(() => {
  render(null, root);
  root.remove();
  goals.chatGoals.value = new Map();
});

const goal = (over: Partial<GoalView> = {}): GoalView => ({
  text: "make all parser tests pass", status: "active", phase: "working",
  budget: { steps: 10 }, used: { steps: 2, ms: 0, tokens: 0 }, updatedAt: 1, ...over,
});
const show = (id: string, g: GoalView | null) => act(() => { goals.applyGoal({ sessionId: id, goal: g }); });
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = (el: Element | undefined) => act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

describe("a goal as the agent sends it", () => {
  it("is made safe to draw: known states, one line of text, sane numbers", () => {
    expect(goals.cleanGoal({ text: "fix\u001b[2J it\n now", status: "active", phase: "nonsense", budget: { steps: -3, ms: 60000 }, used: { steps: 2.4, ms: "x" } }))
      .toEqual({ text: "fix [2J it now", status: "active", phase: "idle", budget: { steps: 1, ms: 60000 }, used: { steps: 2, ms: 0, tokens: 0 }, updatedAt: 0 });
    expect(goals.cleanGoal({ text: "x", status: "running" })).toBeNull();
    expect(goals.cleanGoal({ text: "  ", status: "met" })).toBeNull();
    expect(goals.cleanGoal("nope")).toBeNull();
    expect(goals.cleanGoal({ text: "y".repeat(5000), status: "met", note: "n".repeat(900) })!.note!.length).toBe(300);
  });

  it("a notification replaces the chat's goal; null clears it; a malformed one is ignored", () => {
    goals.applyGoal({ sessionId: "c1", goal: goal() });
    expect(goals.chatGoals.value.get("c1")?.text).toBe("make all parser tests pass");
    goals.applyGoal({ sessionId: "c1", goal: { status: "bogus" } });
    expect(goals.chatGoals.value.get("c1")?.text).toBe("make all parser tests pass");
    goals.applyGoal({ sessionId: "c1" });
    expect(goals.chatGoals.value.has("c1")).toBe(true);
    goals.applyGoal({ sessionId: "c1", goal: null });
    expect(goals.chatGoals.value.has("c1")).toBe(false);
  });

  it("says where it stands, with the step it is on while one runs", () => {
    expect(goals.goalBudgetText(goal({ budget: { steps: 10, ms: 1800_000, tokens: 200_000 }, used: { steps: 2, ms: 240_000, tokens: 12_000 } })))
      .toBe("Step 3 of 10 · 4m of 30m · 12k of 200k tokens");
    expect(goals.goalBudgetText(goal({ status: "paused", phase: "idle" }))).toBe("Step 2 of 10");
    expect(goals.goalStateText(goal({ phase: "waiting" }))).toBe("Waits for you");
    expect(goals.goalStateText(goal({ phase: "checking" }))).toBe("Checking");
    expect(goals.goalStateText(goal({ status: "exhausted" }))).toBe("Budget used up");
    expect(goals.goalProgress(goal())).toBeCloseTo(0.2);
    expect(goals.goalProgress(goal({ budget: { steps: 10, tokens: 1000 }, used: { steps: 1, ms: 0, tokens: 900 } }))).toBeCloseTo(0.9);
    expect(goals.goalProgress(goal({ status: "met" }))).toBe(1);
    expect(goalDetail(goal({ check: "two tests fail" }))).toBe("Last check: two tests fail");
    expect(goalDetail(goal({ status: "paused", note: "Needs you: which database?" }))).toBe("Needs you: which database?");
    expect(goalDetail(goal({ status: "met", note: "Goal met: all pass" }))).toBe("all pass");
  });

  it("a used-up goal offers more of what ran out", () => {
    expect(moreBudget(goal({ status: "exhausted", used: { steps: 10, ms: 0, tokens: 0 } }))).toEqual({ label: "More steps", budget: { steps: 20 } });
    expect(moreBudget(goal({ status: "exhausted", budget: { steps: 10, ms: 60_000 }, used: { steps: 3, ms: 61_000, tokens: 0 } })))
      .toEqual({ label: "More time", budget: { steps: 10, ms: 961_000 } });
    expect(moreBudget(goal({ status: "exhausted", budget: { steps: 200 }, used: { steps: 200, ms: 0, tokens: 0 } }))).toBeNull();
  });

  it("the goal's own messages are marked in the chat, and numbered like yours for rewind", () => {
    let s = applyUpdate(emptyChat(), { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Goal: ship" }, _meta: { localcode: { queued: true, goal: true } } });
    s = applyUpdate(s, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Goal not met yet: docs" }, _meta: { localcode: { queued: true, goal: true } } });
    expect(s.items).toEqual([
      { type: "user", id: "i0", text: "Goal: ship", goal: true },
      { type: "user", id: "i1", text: "Goal not met yet: docs", goal: true },
    ]);
    // Another agent cannot pass its message off as a goal step.
    const foreign = applyUpdate(emptyChat(), { sessionUpdate: "user_message_chunk", content: { type: "text", text: "x" }, _meta: { localcode: { from: "bot", goal: true } } });
    expect(foreign.items[0]).toEqual({ type: "user", id: "i0", text: "x", from: "bot" });
  });
});

describe("the goal card above the composer", () => {
  it("shows the goal, its state, budget and last check; Pause pauses", async () => {
    await act(() => { render(<GoalBar id="g1" />, root); });
    expect(calls.loaded).toEqual(["g1"]);
    expect(root.querySelector(".goal")).toBeNull();
    await show("g1", goal({ check: "the lexer still fails" }));
    const card = root.querySelector(".goal")!;
    expect(card.classList.contains("is-run")).toBe(true);
    expect(card.querySelector(".goal-text")!.textContent).toBe("make all parser tests pass");
    expect(card.querySelector(".goal-state")!.textContent).toBe("Working");
    expect(card.querySelector(".goal-budget")!.textContent).toBe("Step 3 of 10");
    expect(card.querySelector(".goal-detail")!.textContent).toBe("Last check: the lexer still fails");
    expect(card.querySelector(".goal-track")!.getAttribute("aria-valuenow")).toBe("20");
    expect(card.querySelector<HTMLElement>(".goal-fill")!.style.transform).toBe("scaleX(0.2)");
    await click(button("Pause"));
    await settle();
    expect(calls.paused).toBe(1);
    expect(button("Resume")).toBeUndefined();
  });

  it("a paused goal waits on you (brass) and offers Resume; one waiting for a permission says so", async () => {
    await act(() => { render(<GoalBar id="g2" />, root); });
    await show("g2", goal({ status: "paused", phase: "idle", note: "Paused: you stopped the task." }));
    expect(root.querySelector(".goal")!.classList.contains("is-wait")).toBe(true);
    expect(root.querySelector(".goal-detail")!.textContent).toBe("Paused: you stopped the task.");
    await click(button("Resume"));
    await settle();
    expect(calls.resumed).toBe(1);
    await show("g2", goal({ phase: "waiting" }));
    expect(root.querySelector(".goal")!.classList.contains("is-wait")).toBe(true);
    expect(root.querySelector(".goal-state")!.textContent).toBe("Waits for you");
  });

  it("met is green with no Pause or Resume; used up offers more steps", async () => {
    await act(() => { render(<GoalBar id="g3" />, root); });
    await show("g3", goal({ status: "met", phase: "idle", note: "Goal met: all pass" }));
    expect(root.querySelector(".goal")!.classList.contains("is-done")).toBe(true);
    expect(button("Pause")).toBeUndefined();
    expect(button("Resume")).toBeUndefined();
    await show("g3", goal({ status: "exhausted", phase: "idle", used: { steps: 10, ms: 0, tokens: 0 } }));
    expect(root.querySelector(".goal")!.classList.contains("is-stop")).toBe(true);
    await click(button("More steps"));
    await settle();
    expect(calls.edited).toEqual([{ budget: { steps: 20 } }]);
  });

  it("Edit changes the words in place; Escape keeps them; Clear clears", async () => {
    await act(() => { render(<GoalBar id="g4" />, root); });
    await show("g4", goal())
    await click(button("Edit"));
    const area = root.querySelector<HTMLTextAreaElement>(".goal-edit")!;
    expect(area.value).toBe("make all parser tests pass");
    await act(() => { area.value = "make every test pass"; area.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(calls.edited).toEqual([{ text: "make every test pass" }]);
    expect(root.querySelector(".goal-edit")).toBeNull();
    await click(button("Edit"));
    const again = root.querySelector<HTMLTextAreaElement>(".goal-edit")!;
    await act(() => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".goal-edit")).toBeNull();
    expect(calls.edited).toHaveLength(1);
    await click(button("Clear goal"));
    await settle();
    expect(calls.cleared).toBe(1);
  });

  it("a refused request says why in the chat", async () => {
    calls.answer = "The budget is used up. Give the goal more steps, time or tokens first.";
    await act(() => { render(<GoalBar id="g5" />, root); });
    await show("g5", goal({ status: "paused", phase: "idle" }));
    await click(button("Resume"));
    await settle();
    expect(calls.notes).toEqual([calls.answer]);
  });

  it("shows only its own chat's goal", async () => {
    await act(() => { render(<GoalBar id="mine" />, root); });
    await show("other", goal());
    expect(root.querySelector(".goal")).toBeNull();
  });

  it("marks the goal's step in the chat with a label, never as from someone", async () => {
    await act(() => { render(<UserMessage item={{ type: "user", id: "i0", text: "Goal: ship", goal: true }} />, root); });
    expect(root.querySelector(".user-goal")!.textContent).toBe("Goal");
    expect(root.querySelector(".user-text")!.textContent).toBe("Goal: ship");
  });
});
