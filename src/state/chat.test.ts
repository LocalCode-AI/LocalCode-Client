import { describe, expect, it } from "vitest";
import type { SessionUpdate } from "../acp/types";
import { applyUpdate, emptyChat, endTurn, requestPermission, thinkingOption } from "./chat";

const text = (t: string): SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
const run = (...us: SessionUpdate[]) => us.reduce(applyUpdate, emptyChat());

describe("applyUpdate", () => {
  it("merges consecutive text chunks", () => {
    const s = run(text("Hel"), text("lo"));
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ type: "assistant", text: "Hello" });
  });

  it("keeps a delivered message's sender, even an empty one, and never merges it with yours", () => {
    const said = (t: string, from?: string): SessionUpdate =>
      ({ sessionUpdate: "user_message_chunk", content: { type: "text", text: t }, ...(from !== undefined ? { _meta: { localcode: { from } } } : {}) });
    const s = run(said("Can you ", "backend"), said("update it?", "backend"), said("mine"), said("odd", ""));
    expect(s.items).toEqual([
      { type: "user", id: "i0", text: "Can you update it?", from: "backend" },
      { type: "user", id: "i1", text: "mine" },
      { type: "user", id: "i2", text: "odd", from: "" },
    ]);
  });

  it("keeps thought apart from text", () => {
    const s = run({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } }, text("answer"));
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ thought: "hmm", text: "answer" });
  });

  it("starts a new assistant item after a tool call", () => {
    const s = run(text("a"), { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read x", kind: "read" }, text("b"));
    expect(s.items.map((i) => i.type)).toEqual(["assistant", "tool", "assistant"]);
  });

  it("completes a tool call with a diff", () => {
    const s = run(
      { sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit a.ts", kind: "edit", status: "in_progress" },
      {
        sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed",
        content: [{ type: "diff", path: "a.ts", oldText: null, newText: "new" }],
      },
    );
    expect(s.items[0]).toMatchObject({
      type: "tool", status: "completed", title: "Edit a.ts", diff: { path: "a.ts", oldText: "", newText: "new" },
    });
  });

  it("caps tool output", () => {
    const big = "a".repeat(49_990) + "0123456789";
    const s = run(
      { sessionUpdate: "tool_call", toolCallId: "t1", title: "sh", kind: "execute" },
      { sessionUpdate: "tool_call_update", toolCallId: "t1", content: [{ type: "content", content: { type: "text", text: big } }] },
    );
    const out = (s.items[0] as { output: string }).output;
    expect(out).toHaveLength(20_000);
    expect(out.endsWith("0123456789")).toBe(true);
  });

  it("a permission request hangs off the tool step it names", () => {
    const req = { sessionId: "s", toolCall: { toolCallId: "t1" }, options: [] };
    const s = requestPermission(applyUpdate(emptyChat(), { sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit a.ts", status: "pending" }), req);
    expect(s.permission).toMatchObject({ toolCallId: "t1" });
    expect(s.items).toHaveLength(1);
  });

  it("a permission request for a tool with no step makes one from the request, so the card shows", () => {
    const req = {
      sessionId: "s", options: [],
      toolCall: { toolCallId: "t9", title: "Run rm -rf build", kind: "execute" as const, _meta: { localcode: { dangerous: true } } },
    };
    const s = requestPermission(run(text("Cleaning up.")), req);
    expect(s.permission).toMatchObject({ toolCallId: "t9" });
    expect(s.items.at(-1)).toMatchObject({ type: "tool", id: "t9", title: "Run rm -rf build", kind: "execute", status: "pending", dangerous: true });
    // Without a title the step still says something.
    const bare = requestPermission(emptyChat(), { sessionId: "s", options: [], toolCall: { toolCallId: "t2" } });
    expect(bare.items[0]).toMatchObject({ type: "tool", id: "t2", title: "Run a tool", status: "pending" });
  });

  it("a request for a finished call with a reused id gets a new step", () => {
    const done = run({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a.ts", status: "completed" });
    const s = requestPermission(done, { sessionId: "s", options: [], toolCall: { toolCallId: "t1", title: "Edit a.ts" } });
    expect(s.items).toHaveLength(2);
    expect(s.items[1]).toMatchObject({ id: "t1", title: "Edit a.ts", status: "pending" });
  });

  it("clears the permission when the tool settles", () => {
    const req = { sessionId: "s", toolCall: { toolCallId: "t1" }, options: [] };
    const s = applyUpdate(emptyChat(), { sessionUpdate: "tool_call", toolCallId: "t1", title: "x", status: "pending" });
    const asked = requestPermission(s, req);
    const done = applyUpdate(asked, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });
    expect(done.permission).toBeUndefined();
  });

  it("keeps the config options the agent sends, whole each time, and finds the thinking switch", () => {
    const thinking = { id: "thinking", name: "Thinking", category: "thought_level", type: "select" as const, currentValue: "auto", options: [{ value: "auto", name: "Auto" }, { value: "off", name: "Off" }] };
    const s = run({ sessionUpdate: "config_option_update", configOptions: [thinking] });
    expect(thinkingOption(s)?.currentValue).toBe("auto");
    // Another model that can not be told: the list is empty, the switch goes.
    expect(thinkingOption(applyUpdate(s, { sessionUpdate: "config_option_update", configOptions: [] }))).toBeUndefined();
    // Something that is not a list is no options; one choice is nothing to switch.
    expect(applyUpdate(s, { sessionUpdate: "config_option_update", configOptions: null as never }).configOptions).toEqual([]);
    expect(thinkingOption(run({ sessionUpdate: "config_option_update", configOptions: [{ ...thinking, options: [thinking.options[0]] }] }))).toBeUndefined();
    expect(thinkingOption(run({ sessionUpdate: "config_option_update", configOptions: [{ ...thinking, category: "model" }] }))).toBeUndefined();
  });

  it("tracks mode and usage", () => {
    const s = run({ sessionUpdate: "current_mode_update", currentModeId: "plan" }, { sessionUpdate: "usage_update", used: 5, size: 10 });
    expect(s).toMatchObject({ mode: "plan", usage: { used: 5, size: 10 } });
  });

  it("merges a repeated tool_call id only into an unfinished call", () => {
    const call = { sessionUpdate: "tool_call", toolCallId: "t1", title: "x", kind: "read" } as const;
    const open = run(call, { ...call, status: "pending" });
    expect(open.items).toHaveLength(1);
    const reused = run(call, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" }, { ...call, title: "y" });
    expect(reused.items).toHaveLength(2);
    expect(reused.items[0]).toMatchObject({ status: "completed", title: "x" });
    expect(reused.items[1]).toMatchObject({ status: "in_progress", title: "y" });
  });

  it("keeps the reason a permission was asked for", () => {
    const s = run({
      sessionUpdate: "tool_call", toolCallId: "t1", title: "Run rm", kind: "execute", status: "pending",
      _meta: { localcode: { dangerous: true, reason: "Deletes files" } },
    });
    expect(s.items[0]).toMatchObject({ dangerous: true, reason: "Deletes files" });
  });

  it("turns an error notice into an error item with its code", () => {
    const s = run(
      { sessionUpdate: "notice", severity: "info", title: "Compacted" },
      { sessionUpdate: "notice", severity: "error", title: "fetch failed", code: "provider_unreachable" },
      { sessionUpdate: "notice", severity: "error", title: "Something broke" },
    );
    expect(s.items).toEqual([
      { type: "notice", id: "i0", text: "Compacted", tone: "info" },
      { type: "notice", id: "i1", text: "fetch failed", tone: "error", code: "provider_unreachable" },
      { type: "notice", id: "i2", text: "Something broke", tone: "error" },
    ]);
  });
});

describe("endTurn", () => {
  const tool = (id: string, status: "pending" | "in_progress" | "completed" | "failed"): SessionUpdate =>
    ({ sessionUpdate: "tool_call", toolCallId: id, title: `Step ${id}`, kind: "read", status });

  it("settles steps the agent left running or pending as cancelled, so nothing keeps working", () => {
    const s = endTurn({ ...run(tool("a", "completed"), tool("b", "failed"), tool("c", "in_progress"), tool("d", "pending")), running: true });
    expect(s.running).toBe(false);
    expect(s.items.map((i) => (i.type === "tool" ? i.status : i.type))).toEqual(["completed", "failed", "cancelled", "cancelled"]);
  });

  it("drops an open permission question", () => {
    const s = endTurn(requestPermission({ ...run(tool("a", "pending")), running: true }, {
      sessionId: "x", toolCall: { toolCallId: "a" }, options: [{ optionId: "o", name: "Allow", kind: "allow_once" }],
    }));
    expect(s.permission).toBeUndefined();
  });

  it("keeps the same state when there is nothing to settle", () => {
    const s = { ...run(tool("a", "completed")), running: false };
    expect(endTurn(s).items).toBe(s.items);
  });
});
