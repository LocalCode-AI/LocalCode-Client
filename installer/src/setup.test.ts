import { describe, expect, it } from "vitest";

// The app's motion rules (src/styles/motion.test.ts), checked on the setup's own stylesheet and
// scripts: tokens only, opacity and transform only, no will-change, and no dashes in what it says.
const read = (files: Record<string, string>) => new Map(Object.entries(files).map(([p, text]) => [p.split("/").pop()!, text]));
const STYLE = read(import.meta.glob("./setup.css", { query: "?raw", import: "default", eager: true })).get("setup.css")!;
const MOTION = read(import.meta.glob("../../src/styles/motion.css", { query: "?raw", import: "default", eager: true })).get("motion.css")!;
const SOURCES = new Map(Object.entries(
  import.meta.glob(["./*.{ts,tsx}", "!./*.test.*"], { query: "?raw", import: "default", eager: true }) as Record<string, string>,
));
const css = STYLE.replace(/\/\*[\s\S]*?\*\//g, "");

function declarations(text: string): Array<{ prop: string; value: string }> {
  const out: Array<{ prop: string; value: string }> = [];
  for (const m of text.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) out.push({ prop: m[1], value: m[2].trim() });
  return out;
}

function keyframes(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /@keyframes\s+([\w-]+)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 1, i = re.lastIndex;
    for (; i < text.length && depth; i++) depth += text[i] === "{" ? 1 : text[i] === "}" ? -1 : 0;
    out.set(m[1], text.slice(re.lastIndex, i - 1));
  }
  return out;
}

const RAW_TIMING = /\b\d*\.?\d+m?s\b|cubic-bezier|\blinear\b|\bease(-in|-out|-in-out)?\b|steps\(/;

describe("setup window styles", () => {
  it("times everything with the app's motion tokens", () => {
    const defined = new Set([...MOTION.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const offenders: string[] = [];
    for (const d of declarations(css)) {
      if (!/^(animation|transition)/.test(d.prop)) continue;
      if (RAW_TIMING.test(d.value.replace(/var\(--[\w-]+\)/g, ""))) offenders.push(`${d.prop}: ${d.value}`);
      for (const m of d.value.matchAll(/var\((--(?:dur|ease|spring|stagger|intro|view)[\w-]*)/g)) {
        if (!defined.has(m[1]) && !/^--view-(dur|ease)$/.test(m[1])) offenders.push(`unknown token ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("animates only opacity and transform (the leaving view also blurs, as the app's switch does)", () => {
    const offenders: string[] = [];
    for (const [name, body] of keyframes(css)) {
      for (const d of declarations(body)) {
        if (/^(opacity|transform)$/.test(d.prop) || (d.prop === "filter" && name === "view-out")) continue;
        offenders.push(`@keyframes ${name}: ${d.prop}`);
      }
    }
    for (const d of declarations(css).filter((d) => d.prop === "transition")) {
      for (const part of d.value.split(",")) {
        const prop = part.trim().split(/\s+/)[0];
        if (!/^(transform|opacity|color|background-color|border-color)$/.test(prop)) offenders.push(`transition ${prop}`);
      }
    }
    expect(offenders).toEqual([]);
    expect(css).not.toMatch(/will-change|backdrop-filter/);
  });

  it("leaves quicker than it enters", () => {
    expect(css).toMatch(/\.view-out \{[^}]*animation: view-out var\(--dur-switch-out\) var\(--ease-in\)/);
    expect(css).toMatch(/\.view\.is-switched \{[^}]*--view-dur: var\(--dur-switch-in\)/);
    expect(css).toMatch(/\.setup\.is-leaving > \* \{[^}]*var\(--dur-out-3\) var\(--ease-in\)/);
  });

  it("loads nothing from elsewhere", () => {
    expect(STYLE).not.toMatch(/url\(\s*["']?https?:|@import\s+["']?https?:/);
    for (const [f, text] of SOURCES) expect(text, f).not.toMatch(/https?:\/\/(?!schema)/);
  });

  it("writes its timing through the tokens in scripts too", () => {
    const raw = [/cubic-bezier|linear\(/, /duration:\s*\d/, /easing:\s*["'`]/, /\.style\.(transition|animation)\w*\s*=/];
    const offenders: string[] = [];
    for (const [f, text] of SOURCES) for (const re of raw) if (re.test(text)) offenders.push(`${f}: ${re}`);
    expect(offenders).toEqual([]);
  });

  it("says nothing with a dash", () => {
    const dash = new RegExp("[\\u2013\\u2014]");
    for (const [f, text] of SOURCES) expect(text, f).not.toMatch(dash);
    expect(STYLE).not.toMatch(dash);
  });
});
