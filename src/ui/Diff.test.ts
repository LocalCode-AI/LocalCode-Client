import { describe, expect, it } from "vitest";
import { diffLines } from "./Diff";

const kinds = (d: ReturnType<typeof diffLines>) => d.map((l) => (l.kind === "gap" ? `gap${l.count}` : l.kind[0]));

describe("diffLines", () => {
  it("marks a changed line as removed then added, with line numbers", () => {
    const d = diffLines("a\nb\nc\n", "a\nB\nc\n");
    expect(kinds(d)).toEqual(["s", "d", "a", "s"]);
    expect(d[1]).toMatchObject({ kind: "del", text: "b", old: 2 });
    expect(d[2]).toMatchObject({ kind: "add", text: "B", new: 2 });
    expect(d[3]).toMatchObject({ kind: "same", old: 3, new: 3 });
  });

  it("shows a new file as all added", () => {
    expect(kinds(diffLines("", "x\ny"))).toEqual(["a", "a"]);
  });

  it("folds long unchanged runs into a gap", () => {
    const old = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const neu = old.replace("l10", "L10");
    // 3 lines of context on each side of the change, the rest folded
    expect(kinds(diffLines(old, neu))).toEqual(["gap7", "s", "s", "s", "d", "a", "s", "s", "s", "gap6"]);
  });

  it("finds an insertion in the middle", () => {
    expect(kinds(diffLines("a\nb\nc", "a\nb\nx\nc"))).toEqual(["s", "s", "a", "s"]);
  });
});
