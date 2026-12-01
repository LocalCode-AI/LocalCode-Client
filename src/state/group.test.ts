import { describe, expect, it } from "vitest";
import type { ChatSummary } from "../acp/types";
import { areaGroups, chatKind, groupByDate, groupChats, splitPinned } from "./group";

const c = (id: string, cwd: string, updatedAt: number): ChatSummary => ({ id, title: id, cwd, mode: "build", updatedAt });
const q = (id: string, updatedAt: number): ChatSummary => ({ id, title: id, cwd: "", mode: "build", kind: "chat", updatedAt });

describe("groupChats", () => {
  it("groups 3 chats in 2 folders, newest group first", () => {
    const g = groupChats([c("a", "C:\\p\\old", 1), c("b", "C:\\p\\new", 5), c("c", "C:\\p\\old", 9)]);
    expect(g.map((x) => x.name)).toEqual(["old", "new"]);
    expect(g[0].chats.map((x) => x.id)).toEqual(["c", "a"]);
  });

  it("adds an empty group for the open folder", () => {
    const g = groupChats([c("a", "/x/y", 1)], "/x/z");
    expect(g[0]).toMatchObject({ name: "z", chats: [] });
  });
});

describe("groupByDate", () => {
  // Saturday 2026-11-28, 15:00 local time.
  const now = new Date(2026, 10, 28, 15, 0).getTime();
  const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();

  it("sorts chats into today, yesterday, the previous 7 days and older, newest first", () => {
    const g = groupByDate([
      q("old", at(1)), q("today-early", at(28, 0)), q("week", at(22)), q("yesterday-late", at(27, 23)),
      q("today", at(28, 14)), q("yesterday", at(27, 1)), q("week-edge", at(21, 0)), q("just-older", at(20, 23)),
    ], now);
    expect(g.map((x) => x.name)).toEqual(["Today", "Yesterday", "Previous 7 days", "Older"]);
    expect(g.map((x) => x.chats.map((y) => y.id))).toEqual([
      ["today", "today-early"], ["yesterday-late", "yesterday"], ["week", "week-edge"], ["just-older", "old"],
    ]);
  });

  it("leaves out groups with no chats, and keys each group by its name", () => {
    const g = groupByDate([q("a", at(28, 9)), q("b", at(2))], now);
    expect(g.map((x) => [x.key, x.name])).toEqual([["Today", "Today"], ["Older", "Older"]]);
  });

  it("counts a calendar day, not 24 hours: last night is yesterday even a few hours ago", () => {
    const morning = new Date(2026, 10, 28, 1, 0).getTime();
    expect(groupByDate([q("late", at(27, 23))], morning)[0].name).toBe("Yesterday");
  });
});

describe("areas", () => {
  it("counts a chat without a kind (an older agent's) as a code chat", () => {
    expect(chatKind(c("a", "/p", 1))).toBe("code");
    expect(chatKind(q("b", 1))).toBe("chat");
  });

  it("lists each area's own chats: chats by date, code chats by folder", () => {
    const now = new Date(2026, 10, 28, 15).getTime();
    const list = [c("a", "/p/x", now - 10), q("b", now - 5), c("d", "/p/y", now - 1)];
    expect(areaGroups(list, "chat", now).map((g) => [g.name, g.chats.map((x) => x.id)])).toEqual([["Today", ["b"]]]);
    expect(areaGroups(list, "code", now).map((g) => [g.name, g.chats.map((x) => x.id)])).toEqual([["y", ["d"]], ["x", ["a"]]]);
  });
});

describe("splitPinned", () => {
  it("gives the area's pinned chats in pin order and leaves every pinned chat out of the rest", () => {
    const list = [c("a", "/p", 1), c("b", "/p", 2), q("x", 3), c("d", "/p", 4)];
    const { group, rest } = splitPinned(list, "code", ["x", "b", "gone", "a"]);
    expect(group).toMatchObject({ key: "pinned", name: "Pinned" });
    expect(group!.chats.map((x) => x.id)).toEqual(["b", "a"]);
    // The pinned quick chat is in Chat's Pinned group, not repeated in its own date group either.
    expect(rest.map((x) => x.id)).toEqual(["d"]);
    expect(splitPinned(list, "chat", ["x"]).group!.chats.map((x) => x.id)).toEqual(["x"]);
    expect(splitPinned(list, "agents", ["x"]).group).toBeNull();
  });
});
