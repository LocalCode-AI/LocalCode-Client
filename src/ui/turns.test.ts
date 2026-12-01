import { describe, expect, it } from "vitest";
import type { Item } from "../state/chat";
import { groupTurns } from "./turns";

const user = (id: string): Item => ({ type: "user", id, text: id });
const said = (id: string, text = "x"): Item => ({ type: "assistant", id, text, thought: "" });
const tool = (id: string): Item => ({ type: "tool", id, title: id, kind: "read", status: "completed", output: "" });

describe("groupTurns", () => {
  it("hangs everything after a user message on that turn's thread", () => {
    const t = groupTurns([user("u1"), said("a1"), tool("t1"), said("a2"), user("u2"), said("a3")]);
    expect(t.map((x) => [x.user?.id, x.steps.map((s) => s.id)])).toEqual([
      ["u1", ["a1", "t1", "a2"]],
      ["u2", ["a3"]],
    ]);
  });

  it("marks the last assistant text as the answer", () => {
    const [t] = groupTurns([user("u1"), said("a1"), tool("t1"), said("a2")]);
    expect(t.answer?.id).toBe("a2");
  });

  it("has no answer when the turn ends on a tool or on thought only", () => {
    expect(groupTurns([user("u1"), said("a1"), tool("t1")])[0].answer).toBeUndefined();
    expect(groupTurns([user("u1"), said("a1", "")])[0].answer).toBeUndefined();
  });

  it("keeps steps that arrive before any user message", () => {
    const t = groupTurns([said("a0"), user("u1")]);
    expect(t[0].user).toBeUndefined();
    expect(t[0].steps.map((s) => s.id)).toEqual(["a0"]);
  });

  it("keeps the answer when notices follow it", () => {
    const note: Item = { type: "notice", id: "n1", text: "The turn stopped because the model ran out of tokens.", tone: "info" };
    const [t] = groupTurns([user("u1"), tool("t1"), said("a1"), note]);
    expect(t.answer?.id).toBe("a1");
    expect(t.retryAtEnd).toBe(false);
  });

  it("offers Retry at the end of a turn without an answer", () => {
    const err: Item = { type: "notice", id: "n1", text: "agent exited", tone: "error" };
    for (const t of [groupTurns([user("u1"), err])[0], groupTurns([user("u1"), said("a1"), tool("t1")])[0]]) {
      expect(t.answer).toBeUndefined();
      expect(t.retryAtEnd).toBe(true);
    }
    // Nothing to retry without the user's message.
    expect(groupTurns([said("a0", "")])[0].retryAtEnd).toBe(false);
  });

  it("offers no Retry for a message another agent sent", () => {
    const from = (id: string, sender: string): Item => ({ type: "user", id, text: id, from: sender });
    expect(groupTurns([from("u1", "backend")])[0].retryAtEnd).toBe(false);
    expect(groupTurns([from("u1", "")])[0].retryAtEnd).toBe(false);
    expect(groupTurns([user("u1")])[0].retryAtEnd).toBe(true);
  });
});
