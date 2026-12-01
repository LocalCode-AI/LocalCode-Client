import { describe, expect, it } from "vitest";
import { fuzzyScore, rankSections } from "./Palette";

describe("fuzzyScore", () => {
  it("matches letters in order", () => {
    expect(fuzzyScore("nc", "New chat")).not.toBeNull();
    expect(fuzzyScore("cn", "New chat")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("prefers a whole word start over scattered letters", () => {
    expect(fuzzyScore("set", "Open settings")!).toBeGreaterThan(fuzzyScore("set", "Reset the chat")!);
    expect(fuzzyScore("anim", "Animations")!).toBeGreaterThan(fuzzyScore("anim", "A new idea in main")!);
    expect(fuzzyScore("chat", "New chat")!).toBeGreaterThan(fuzzyScore("chat", "Copy the last answer")!);
  });
});

describe("rankSections", () => {
  const sections = [
    { name: "Chats", items: [{ id: "a", label: "Fix the login bug" }, { id: "b", label: "Explain the parser" }] },
    { name: "Commands", items: [{ id: "new", label: "New chat" }, { id: "settings", label: "Open settings" }] },
    { name: "Settings", items: [{ id: "animations", label: "Animations", hint: "on" }] },
  ];

  it("keeps the order and tags sections when there is no query", () => {
    const r = rankSections("", sections);
    expect(r.map((i) => i.id)).toEqual(["a", "b", "new", "settings", "animations"]);
    expect(r.map((i) => i.section)).toEqual(["Chats", "Chats", "Commands", "Commands", "Settings"]);
  });

  it("drops what does not match and puts the best section first", () => {
    expect(rankSections("anim", sections).map((i) => i.id)).toEqual(["animations"]);
    const r = rankSections("settings", sections);
    expect(r[0].id).toBe("settings");
    expect(r.map((i) => i.id)).not.toContain("a");
  });
});
