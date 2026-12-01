import { describe, expect, it } from "vitest";
import { AcpClient } from "../acp/client";
import type { Transport } from "../acp/transport";
import type { Hunk, SessionUpdate } from "../acp/types";
import { applyUpdate, cleanHunks, emptyChat, MAX_HUNKS } from "./chat";
import { gapBetween, hunkRows } from "../ui/HunkDiff";

const H1: Hunk = { oldStart: 2, newStart: 2, oldLines: ["two"], newLines: ["TWO"], before: ["one"], after: ["three", "four", "five"] };
const H2: Hunk = { oldStart: 9, newStart: 9, oldLines: ["nine"], newLines: ["NINE"], before: ["six", "seven", "eight"], after: ["ten", ""] };

const call = (hunks: unknown): SessionUpdate => ({
  sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit file.txt", kind: "edit", status: "pending",
  _meta: { localcode: { reason: "Edit file.txt", hunks } },
});

describe("hunks from the agent", () => {
  it("are kept on the step when well formed", () => {
    const s = applyUpdate(emptyChat(), call([H1, H2]));
    expect(s.items[0]).toMatchObject({ type: "tool", hunks: [H1, H2] });
  });

  it("survive the step's later updates", () => {
    const s = applyUpdate(applyUpdate(emptyChat(), call([H1, H2])), { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress" });
    expect(s.items[0]).toMatchObject({ hunks: [H1, H2], status: "in_progress" });
  });

  it("are dropped whole when anything is off", () => {
    const bad: unknown[] = [
      undefined, "x", [H1], [],
      [H1, { ...H2, oldStart: 0 }], [H1, { ...H2, oldStart: 2.5 }], [H1, { ...H2, newLines: [1] }],
      [H1, { ...H2, before: "six" }], [H1, null],
      // Out of order or overlapping.
      [H2, H1], [H1, { ...H2, oldStart: 4, before: ["three"] }],
      Array.from({ length: MAX_HUNKS + 1 }, (_, i) => ({ ...H1, oldStart: i * 10 + 2, before: [], after: [] })),
    ];
    for (const raw of bad) expect(cleanHunks(raw), JSON.stringify(raw)?.slice(0, 80)).toBeUndefined();
    const s = applyUpdate(emptyChat(), call([H1, { ...H2, oldLines: "nine" }]));
    expect(s.items[0]).not.toHaveProperty("hunks");
  });

  it("refuse huge line counts", () => {
    const long = Array.from({ length: 3000 }, () => "x");
    expect(cleanHunks([{ ...H1, newLines: long }, { ...H2, newLines: long }])).toBeUndefined();
  });
});

describe("hunk rows", () => {
  it("number old and new lines, removals before additions", () => {
    expect(hunkRows(H1)).toEqual([
      { kind: "same", text: "one", old: 1, new: 1 },
      { kind: "del", text: "two", old: 2 },
      { kind: "add", text: "TWO", new: 2 },
      { kind: "same", text: "three", old: 3, new: 3 },
      { kind: "same", text: "four", old: 4, new: 4 },
      { kind: "same", text: "five", old: 5, new: 5 },
    ]);
  });

  it("count the unchanged lines neither hunk shows", () => {
    expect(gapBetween(H1, H2)).toBe(0);
    expect(gapBetween(H1, { ...H2, oldStart: 12, newStart: 12 })).toBe(3);
  });

  it("drop a CRLF file's \\r", () => {
    expect(hunkRows({ ...H1, before: ["one\r"], oldLines: ["two\r"] })[0].text).toBe("one");
  });
});

describe("the answer", () => {
  function pair() {
    const sent: string[] = [];
    const lineCbs: Array<(l: string) => void> = [];
    const transport: Transport = {
      send: (line) => { sent.push(line); }, onLine: (cb) => { lineCbs.push(cb); }, onStderr: () => {}, onExit: () => {},
      restart: async () => {}, flush: async () => {},
    };
    return { transport, messages: () => sent.map((l) => JSON.parse(l)), push: (m: unknown) => lineCbs.forEach((cb) => cb(JSON.stringify(m))) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("carries the hunks left out in _meta, and nothing extra otherwise", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const answers = [
      { outcome: "selected" as const, optionId: "allow", rejectHunks: [1] },
      { outcome: "selected" as const, optionId: "allow" },
      { outcome: "selected" as const, optionId: "allow", rejectHunks: [] },
    ];
    client.onPermission(async () => answers.shift()!);
    for (const id of [1, 2, 3]) a.push({ jsonrpc: "2.0", id, method: "session/request_permission", params: { sessionId: "s", toolCall: { toolCallId: "t" }, options: [] } });
    await flush();
    expect(a.messages()).toEqual([
      { jsonrpc: "2.0", id: 1, result: { outcome: { outcome: "selected", optionId: "allow" }, _meta: { localcode: { rejectHunks: [1] } } } },
      { jsonrpc: "2.0", id: 2, result: { outcome: { outcome: "selected", optionId: "allow" } } },
      { jsonrpc: "2.0", id: 3, result: { outcome: { outcome: "selected", optionId: "allow" } } },
    ]);
  });
});
