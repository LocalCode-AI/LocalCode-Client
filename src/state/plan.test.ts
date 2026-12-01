import { describe, expect, it } from "vitest";
import type { PlanEntry, SessionUpdate } from "../acp/types";
import { groupTurns } from "../ui/turns";
import { applyUpdate, emptyChat, MAX_PLAN_ENTRIES } from "./chat";

const plan = (entries: unknown): SessionUpdate => ({ sessionUpdate: "plan", entries } as SessionUpdate);
const user = (t: string): SessionUpdate => ({ sessionUpdate: "user_message_chunk", content: { type: "text", text: t } });
const text = (t: string): SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
const tool = (id: string): SessionUpdate => ({ sessionUpdate: "tool_call", toolCallId: id, title: "Read a.ts", kind: "read", status: "completed" });
const run = (...us: SessionUpdate[]) => us.reduce(applyUpdate, emptyChat());

const three: PlanEntry[] = [
  { content: "Find the config loader", status: "completed", priority: "medium" },
  { content: "Add the setting", status: "in_progress", priority: "medium" },
  { content: "Run the tests", status: "pending", priority: "medium" },
];

describe("plan updates", () => {
  it("become a step of the turn", () => {
    const s = run(user("do it"), plan(three));
    expect(s.items).toEqual([
      { type: "user", id: "i0", text: "do it" },
      { type: "plan", id: "i1", entries: three.map(({ content, status }) => ({ content, status })) },
    ]);
  });

  it("replace the turn's list where it stands, keeping its id, so it ticks off in place", () => {
    const later = three.map((e) => ({ ...e, status: "completed" as const }));
    const s = run(user("do it"), plan(three), tool("t1"), text("working on it"), plan(later));
    expect(s.items.map((i) => i.type)).toEqual(["user", "plan", "tool", "assistant"]);
    const p = s.items[1];
    expect(p.id).toBe("i1");
    expect(p.type === "plan" && p.entries.every((e) => e.status === "completed")).toBe(true);
  });

  it("start a new list in the next turn and leave the last turn's as it ended", () => {
    const s = run(user("one"), plan(three), text("done"), user("two"), plan([{ content: "Next", status: "pending" }]));
    const plans = s.items.filter((i) => i.type === "plan");
    expect(plans.map((p) => p.type === "plan" && p.entries.length)).toEqual([3, 1]);
  });

  it("keep only what is safe to draw: text content, known states, a capped list", () => {
    const s = run(user("x"), plan([
      { content: "  spaced\n\nout  ", status: "in_progress" },
      { content: "odd state", status: "blocked" },
      { content: 42, status: "pending" },
      { content: "", status: "pending" },
      null,
      "text",
      { content: "y".repeat(2000), status: "completed" },
    ]));
    const p = s.items[1];
    expect(p.type).toBe("plan");
    if (p.type !== "plan") return;
    expect(p.entries.map((e) => e.status)).toEqual(["in_progress", "pending", "completed"]);
    expect(p.entries[0].content).toBe("spaced out");
    expect(p.entries[2].content).toHaveLength(500);
    const many = run(user("x"), plan(Array.from({ length: 300 }, (_, i) => ({ content: `s${i}`, status: "pending" }))));
    expect(many.items[1].type === "plan" && many.items[1].entries.length).toBe(MAX_PLAN_ENTRIES);
  });

  it("ignore a list that is no list, and an empty one where there is none", () => {
    expect(run(user("x"), plan("nope")).items).toHaveLength(1);
    expect(run(user("x"), plan([])).items).toHaveLength(1);
  });

  it("empty the turn's list when the agent clears it", () => {
    const s = run(user("x"), plan(three), plan([]));
    expect(s.items[1]).toEqual({ type: "plan", id: "i1", entries: [] });
  });

  it("are replayed like live ones when a chat is loaded", () => {
    const later = three.map((e) => ({ ...e, status: "completed" as const }));
    const live = run(user("do it"), plan(three), tool("t1"), plan(later), text("Done."));
    const replay = run(user("do it"), plan(three), tool("t1"), plan(later), text("Done."));
    expect(replay).toEqual(live);
  });

  it("leave the turn's answer to the text after them", () => {
    const [turn] = groupTurns(run(user("do it"), plan(three), text("All done.")).items);
    expect(turn.steps.map((s) => s.type)).toEqual(["plan", "assistant"]);
    expect(turn.answer?.text).toBe("All done.");
    // A turn that stopped at its list has no answer, so Retry is offered.
    const [stopped] = groupTurns(run(user("do it"), plan(three)).items);
    expect(stopped.answer).toBeUndefined();
    expect(stopped.retryAtEnd).toBe(true);
  });
});
