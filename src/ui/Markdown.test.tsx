// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "preact-render-to-string";
import { Markdown } from "./Markdown";

const html = (text: string, streaming = false) => render(<Markdown text={text} streaming={streaming} />);

describe("Markdown", () => {
  it("renders raw html as text", () => {
    const out = html("<script>alert(1)</script>");
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;script>alert(1)&lt;/script>");
  });
  it("drops javascript: links", () => {
    const out = html("[x](javascript:alert(1))");
    expect(out).not.toContain("<a");
    expect(out).toContain("x");
  });
  it("keeps https links", () => {
    expect(html("[x](https://example.com)")).toContain('<a href="https://example.com/"');
  });
  it("renders fenced code with data-lang", () => {
    expect(html("```ts\nconst a = 1;\n```")).toContain('<pre data-lang="ts">');
  });
  it("renders an unfinished fence as code while streaming", () => {
    const out = html("```ts\nconst a = ", true);
    expect(out).toContain("<pre");
    expect(out).not.toContain("<p>");
  });
  it("renders tables, lists and emphasis", () => {
    const out = html("| a | b |\n|---|---|\n| 1 | 2 |\n\n- **x**\n- y");
    expect(out).toContain("<table");
    expect(out).toContain("<ul>");
    expect(out).toContain("<strong>x</strong>");
  });
  it.each(["data:text/html,x", "vbscript:msgbox(1)", "//evil.com", "mailto:a@b.c", "JaVaScRiPt:alert(1)"])(
    "renders no anchor for %s",
    (href) => {
      const out = html(`[x](${href})`);
      expect(out).not.toContain("<a");
      expect(out).toContain("x");
    },
  );
  it("does not render images", () => {
    const out = html("![alt](https://evil.com/x.png)");
    expect(out).not.toContain("<img");
    expect(out).toContain("alt");
  });
  it("renders inline html in a paragraph as text", () => {
    const out = html("hello <img src=x onerror=alert(1)> world");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img src=x onerror=alert(1)>");
  });
  it("decodes entities in text", () => {
    expect(html("x &amp; y &lt;b&gt; &#65; &amp;lt;")).toContain("x &amp; y &lt;b> A &amp;lt;");
  });
  it("shows the real url as title on links", () => {
    expect(html("[x](https://example.com)")).toContain('title="https://example.com/"');
  });
});
