// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cachedHighlight, highlight } from "./highlight";

describe("highlight", () => {
  it("escapes markup in the input", async () => {
    const out = await highlight("<script>alert(1)</script>", "html");
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;");
  });
  it("caches by code and language", async () => {
    const out = await highlight("const a = 1;", "ts");
    expect(out).toContain("hljs-keyword");
    expect(cachedHighlight("const a = 1;", "ts")).toBe(out);
  });
  it("returns null for unknown languages and prototype names", async () => {
    expect(await highlight("x", "nope")).toBeNull();
    expect(await highlight("x", "constructor")).toBeNull();
    expect(await highlight("x", "__proto__")).toBeNull();
  });
  it("skips very large input", async () => {
    expect(await highlight("a".repeat(20_001), "ts")).toBeNull();
  });
});
