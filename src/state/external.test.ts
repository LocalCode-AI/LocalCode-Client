import { describe, expect, it } from "vitest";
import type { ExternalSession } from "../acp/types";
import { unopened } from "./external";

const s = (over: Partial<ExternalSession>): ExternalSession =>
  ({ agent: "claude", sessionId: "x", title: "T", cwd: "/a", updatedAt: 1, live: false, chatId: null, source: "terminal", ...over });

describe("sessions found on this computer", () => {
  const list = [
    s({ sessionId: "1", title: "Fix the parser", updatedAt: 1 }),
    s({ sessionId: "2", title: "Shop checkout", cwd: "/work/shop", updatedAt: 3, source: "desktop" }),
    s({ sessionId: "3", title: "Opened already", chatId: "a_1", updatedAt: 5 }),
    s({ sessionId: "4", agent: "codex", title: "Rate limit", updatedAt: 4 }),
  ];
  it("lists an agent's sessions not opened yet, newest first", () => {
    expect(unopened(list, "claude").map((x) => x.sessionId)).toEqual(["2", "1"]);
    expect(unopened(list, "codex").map((x) => x.sessionId)).toEqual(["4"]);
  });
  it("narrows them by title or folder for the sidebar search", () => {
    expect(unopened(list, "claude", "PARSER").map((x) => x.sessionId)).toEqual(["1"]);
    expect(unopened(list, "claude", "shop").map((x) => x.sessionId)).toEqual(["2"]);
    expect(unopened(list, "claude", "nothing")).toEqual([]);
  });
});
