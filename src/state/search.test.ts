// @vitest-environment jsdom
// The search's pure parts: which message a hit means once the chat is open, where the word is in
// what is shown, the sidebar's shorter line, and where the palette puts the hits.
import { describe, expect, it } from "vitest";
import type { Item } from "./chat";
import { findTarget, rangeOf } from "./search";
import { around } from "../ui/Marked";
import { withHits } from "../ui/Palette";

const user = (id: string, text: string): Item => ({ type: "user", id, text });
const answer = (id: string, text: string): Item => ({ type: "assistant", id, text, thought: "" });

describe("findTarget", () => {
  const items: Item[] = [
    user("i0", "deploy now"), answer("i1", "Deploying. Deploy done."),
    { type: "tool", id: "t", title: "deploy", kind: "execute", status: "completed", output: "deploy deploy" },
    user("i3", "deploy now"), answer("i4", "Deploy failed, deploy again?"),
  ];

  it("takes the nth message that holds the anchor, and which occurrence of the word it is", () => {
    expect(findTarget(items, { chatId: "c", terms: ["deploy"], anchor: "deploy now", nth: 1 })).toEqual({ itemId: "i3", term: "deploy", occurrence: 0 });
    expect(findTarget(items, { chatId: "c", terms: ["deploy"], anchor: "deploy again", nth: 0 })).toEqual({ itemId: "i4", term: "deploy", occurrence: 1 });
  });

  it("falls back to the last holder, then to the first message with a word, never a tool's output", () => {
    expect(findTarget(items, { chatId: "c", terms: ["deploy"], anchor: "deploy now", nth: 7 })?.itemId).toBe("i3");
    expect(findTarget(items, { chatId: "c", terms: ["failed"], anchor: "not in any message" })).toEqual({ itemId: "i4", term: "failed", occurrence: 0 });
    expect(findTarget(items, { chatId: "c", terms: ["output"] })).toBeNull();
    expect(findTarget(items, { chatId: "c", terms: [] })).toBeNull();
  });
});

describe("rangeOf", () => {
  it("finds the nth word across the text nodes it spans, case ignored, outside a folded thought", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div class="thinking">pnpm in a thought</div><p>Use <b>pn</b>pm, then PNPM again.</p>`;
    const first = rangeOf(root, "pnpm", 0)!;
    expect(first.toString()).toBe("pnpm");
    expect(first.startContainer.parentElement!.tagName).toBe("B");
    expect(rangeOf(root, "pnpm", 1)!.toString()).toBe("PNPM");
    // Fewer than asked: the last one there is.
    expect(rangeOf(root, "pnpm", 5)!.toString()).toBe("PNPM");
    expect(rangeOf(root, "yarn", 0)).toBeNull();
  });
});

describe("around", () => {
  it("starts a little before the first mark, at a space, and moves the marks with it", () => {
    const text = "one two three four five six seven eight nine target ten";
    const at = text.indexOf("target");
    const r = around(text, [[at, at + 6]], 10);
    expect(r.text.startsWith("…")).toBe(true);
    expect(r.text.slice(r.marks[0][0], r.marks[0][1])).toBe("target");
    expect(r.text).not.toMatch(/…\S*ight/);
    // Near the start already: as it is.
    expect(around("a target", [[2, 8]], 10)).toEqual({ text: "a target", marks: [[2, 8]] });
  });
});

describe("withHits", () => {
  it("puts the hits after the best section, so the first result stays first", () => {
    const ranked = [
      { id: "cmd:a", label: "A", section: "Commands" }, { id: "cmd:b", label: "B", section: "Commands" },
      { id: "setting:x", label: "X", section: "Settings" },
    ];
    const hits = [{ id: "hit:c", label: "C", section: "In messages" }];
    expect(withHits(ranked, hits).map((i) => i.id)).toEqual(["cmd:a", "cmd:b", "hit:c", "setting:x"]);
    expect(withHits([], hits).map((i) => i.id)).toEqual(["hit:c"]);
    expect(withHits(ranked, [])).toBe(ranked);
  });
});
