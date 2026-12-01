import { describe, expect, it } from "vitest";

// The motion rules from the brief, checked on the source so a stray value cannot slip in.
const raw = (files: Record<string, string>) => new Map(Object.entries(files).map(([p, text]) => [p.split("/").pop()!, text]));
const STYLES = raw(import.meta.glob("./*.css", { query: "?raw", import: "default", eager: true }));
// Every script in src, by path.
const SOURCES = new Map(Object.entries(
  import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../**/*.d.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>,
));
const css = (name: string) => STYLES.get(name)!.replace(/\/\*[\s\S]*?\*\//g, "");
const cssFiles = [...STYLES.keys()];

/** Every `prop: value` declaration in a stylesheet (keyframe steps included). */
function declarations(text: string): Array<{ prop: string; value: string }> {
  const out: Array<{ prop: string; value: string }> = [];
  for (const m of text.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) out.push({ prop: m[1], value: m[2].trim() });
  return out;
}

/** The body of each @keyframes rule, by name. */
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

const RAW_TIMING = /\b\d*\.?\d+m?s\b|cubic-bezier|\blinear\b|\bease(-in|-out|-in-out)?\b|steps\(|step-start|step-end/;
// In scripts: a curve, a numeric duration or easing, or a transition or animation written inline.
const RAW_SCRIPT = [
  /cubic-bezier|linear\(/,
  /duration:\s*\d|easing:\s*["'`]/,
  /\.animate\(\s*[\w.]+\s*,\s*\d/, // el.animate(keyframes, 200)
  /\]\s*,\s*\d+\s*\)/, // el.animate([...], 200)
  /\.style\.(transition|animation)\w*\s*=/,
  /\b(transition|animation)\w*\s*:\s*["'`]/, // style={{ transition: "..." }}
  /setProperty\(\s*["'`](transition|animation)/,
];

/** Innermost `selector { declarations }` rules, so a property can be tied to the rule it sits in. */
function rules(text: string): Array<{ selector: string; body: string }> {
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
}

describe("motion system", () => {
  const motion = css("motion.css");

  it("defines the shared tokens, with the springs as linear() where supported", () => {
    for (const t of [
      "--dur-press: 120ms", "--dur-1: 220ms", "--dur-2: 380ms", "--dur-3: 540ms", "--dur-out-2: 260ms", "--dur-out-3: 340ms",
      "--dur-pulse: 2.2s", "--dur-sweep: 2.4s", "--dur-ring: 1100ms", "--stagger: 45ms",
      "--dur-4: 680ms", "--dur-5: 1200ms", "--dur-switch-out: 240ms", "--dur-switch-in: 720ms", "--switch-out: 48px", "--switch-in: 56px", "--switch-head: 16px", "--switch-dock-from: .6", "--stagger-2: 80ms", "--stagger-word: 35ms", "--stagger-item: 30ms",
      "--rise: 24px", "--rise-2: 16px", "--rise-3: 12px", "--blur-in: 10px", "--blur-out: 8px",
      "--ease-out: cubic-bezier(.32, .72, 0, 1)", "--ease-in: cubic-bezier(.32, 0, .67, 0)", "--ease-in-out: cubic-bezier(.65, 0, .35, 1)",
      // Without linear(), both springs fall back to the long soft deceleration.
      "--spring: var(--ease-out)", "--spring-soft: var(--ease-out)",
      // The startup sequence, about 1.9 s.
      "--intro-stem: 380ms", "--intro-foot: 280ms", "--intro-foot-at: 340ms", "--intro-word: 560ms", "--intro-letter: 560ms",
      "--intro-stagger: 34ms", "--intro-sweep: 1100ms", "--intro-hand: 1350ms", "--intro-fly: 650ms", "--intro-app: 80ms", "--intro-drift: 2.6s",
    ]) {
      expect(motion).toContain(t);
    }
    expect(motion).toMatch(/@supports \(transition-timing-function: linear\(0, 1\)\)\s*\{\s*:root\s*\{\s*--spring: linear\(/);
  });

  it("uses springs generated from the spring equations: --spring never overshoots, --spring-soft barely", () => {
    const points = (name: string) => {
      const m = motion.match(new RegExp(`${name}: linear\\(([^)]*)\\)`));
      return m![1].split(",").map((p) => parseFloat(p));
    };
    for (const name of ["--spring", "--spring-soft"]) {
      const p = points(name);
      expect(p.length, name).toBeGreaterThanOrEqual(30);
      expect(p[0]).toBe(0);
      expect(p[p.length - 1]).toBe(1);
    }
    const smooth = points("--spring");
    expect(smooth.every((v, i) => i === 0 || v >= smooth[i - 1])).toBe(true);
    expect(Math.max(...smooth)).toBe(1);
    const peak = Math.max(...points("--spring-soft"));
    expect(peak).toBeGreaterThan(1.005);
    expect(peak).toBeLessThan(1.03);
  });

  it("has springs that match their equations point by point (scripts/spring-curves.mjs), not a hand-edited curve", () => {
    const points = (name: string) => motion.match(new RegExp(`${name}: linear\\(([^)]*)\\)`))![1].split(",").map((p) => parseFloat(p));
    const solve = (f: (w: number) => number, lo: number, hi: number) => {
      for (let i = 0; i < 200; i++) {
        const mid = (lo + hi) / 2;
        if (Math.sign(f(mid)) === Math.sign(f(lo))) lo = mid; else hi = mid;
      }
      return (lo + hi) / 2;
    };
    // Critically damped, x(1) = 0.999.
    const critical = (w: number) => (t: number) => 1 - (1 + w * t) * Math.exp(-w * t);
    const wc = solve((w) => critical(w)(1) - 0.999, 1, 50);
    // Underdamped with damping .8, its swing under 0.001 at t = 1.
    const z = 0.8;
    const ws = solve((w) => Math.exp(-z * w) / Math.sqrt(1 - z * z) - 0.001, 1, 50);
    const wd = ws * Math.sqrt(1 - z * z);
    const soft = (t: number) => 1 - Math.exp(-z * ws * t) * (Math.cos(wd * t) + (z * ws / wd) * Math.sin(wd * t));
    for (const [name, x] of [["--spring", critical(wc)], ["--spring-soft", soft]] as const) {
      const p = points(name);
      const n = p.length - 1;
      for (let i = 1; i < n; i++) expect(Math.abs(p[i] - x(i / n)), `${name} point ${i}`).toBeLessThan(0.002);
    }
  });

  it("uses only tokens motion.css defines", () => {
    const defined = new Set([...motion.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const used: string[] = [];
    for (const f of cssFiles) {
      for (const d of declarations(css(f))) {
        if (!/^(animation|transition)/.test(d.prop)) continue;
        for (const m of d.value.matchAll(/var\((--(?:dur|ease|spring|stagger|intro)[\w-]*)/g)) used.push(`${f}: ${m[1]}`);
      }
    }
    for (const [f, text] of SOURCES) {
      for (const m of text.matchAll(/motion(?:Ms|Ease)\(\s*["'`](--[\w-]+)/g)) used.push(`${f}: ${m[1]}`);
    }
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((u) => !defined.has(u.split(": ")[1]))).toEqual([]);
  });

  it("closes a little quicker than it opened, with the gentle exit curve", () => {
    const closing = cssFiles.flatMap((f) => declarations(css(f))).filter((d) => /^animation$/.test(d.prop) && /\b(pop-out|rows-out)\b/.test(d.value));
    expect(closing.length).toBeGreaterThan(1);
    for (const d of closing) expect(d.value).toMatch(/var\(--dur-out-[23]\) var\(--ease-in\)/);
  });

  it("keeps every duration and curve in motion.css", () => {
    const offenders: string[] = [];
    for (const f of cssFiles.filter((f) => f !== "motion.css")) {
      for (const d of declarations(css(f))) {
        if (/^(animation|transition)/.test(d.prop) && RAW_TIMING.test(d.value.replace(/var\(--[\w-]+\)/g, ""))) {
          offenders.push(`${f}: ${d.prop}: ${d.value}`);
        }
      }
    }
    // Scripts read the tokens (motionMs, motionEase) instead of writing their own.
    for (const [f, text] of SOURCES) {
      for (const re of RAW_SCRIPT) {
        const hit = text.match(re);
        if (hit) offenders.push(`${f}: ${hit[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("animates only transform and opacity, plus the few exceptions the brief names, each in its one place", () => {
    const animated = /^(transform|opacity|grid-template-rows)$/;
    // The blur reveal, the light sweep and the two drawn strokes (the permission card's edge, a
    // to-do's check, brief 5.14) are the only keyframes allowed more.
    const onlyIn: Record<string, string[]> = { filter: ["reveal", "intro-letter"], "background-position": ["sweep"], "stroke-dashoffset": ["edge-draw", "check-draw"] };
    // Colours change on hover and on the knot.
    // translate is transform's own property (the send button's pull, apart from its press).
    const transitioned = /^(transform|translate|opacity|color|background-color|border-color|none)$/;
    // The composer's wrapper follows its text (brief section 3); nothing else transitions height.
    const heightOnly = ".composer-field";
    const offenders: string[] = [];
    for (const f of cssFiles) {
      for (const [name, body] of keyframes(css(f))) {
        for (const d of declarations(body)) {
          if (animated.test(d.prop) || onlyIn[d.prop]?.includes(name)) continue;
          offenders.push(`${f} @keyframes ${name}: ${d.prop}`);
        }
      }
      for (const r of rules(css(f))) {
        for (const d of declarations(r.body).filter((d) => d.prop === "transition" || d.prop === "transition-property")) {
          for (const part of d.value.split(",")) {
            const prop = part.trim().split(/\s+/)[0];
            if (transitioned.test(prop) || (prop === "height" && r.selector === heightOnly)) continue;
            offenders.push(`${f} ${r.selector}: transition ${prop}`);
          }
        }
      }
      if (/will-change/.test(css(f))) offenders.push(`${f}: will-change`);
    }
    expect(offenders).toEqual([]);
  });

  it("keeps hover colour quick on the send button and the switch, apart from their state change", () => {
    const rule = (file: string, selector: string) => rules(css(file)).find((r) => r.selector === selector)?.body ?? "";
    // The hover is a layer of its own that fades at press speed; the colour of the state keeps its pace.
    expect(rule("composer.css", ".send-button::before")).toMatch(/transition: opacity var\(--dur-press\)/);
    expect(rule("composer.css", ".send-button")).toMatch(/background-color var\(--dur-1\)/);
    expect(rule("settings.css", ".switch-knob::after")).toMatch(/transition: opacity var\(--dur-press\)/);
    expect(rule("settings.css", ".switch-knob")).toMatch(/background-color var\(--dur-1\)/);
    for (const sel of [".send-button:hover:not(:disabled)", ".switch:hover .switch-knob", ".switch.is-on:hover .switch-knob"]) {
      const f = sel.startsWith(".send") ? "composer.css" : "settings.css";
      expect(rule(f, sel), sel).not.toMatch(/background/);
    }
  });

  it("frames the permission card with a plain border, the drawn edge only on top of it", () => {
    const rule = (selector: string) => rules(css("chat.css")).find((r) => r.selector === selector)?.body ?? "";
    // The rest state needs no SVG: a border, brass or red.
    expect(rule(".permission::before")).toMatch(/border: 1px solid/);
    expect(rule(".permission.is-dangerous::before")).toMatch(/border-color: var\(--red\)/);
    // The sweep's geometry is in SVG attributes (Permission.tsx), never in CSS that an engine may ignore.
    expect(rule(".permission-edge rect")).not.toMatch(/(^|[;\s])(x|y|width|height|rx)\s*:/);
    expect(rule(".permission-edge rect")).toMatch(/opacity: 0/);
  });

  it("turns every animation and transition instant with motion off or reduced", () => {
    const instant = "\\{\\s*animation-duration: 0s !important;\\s*animation-delay: 0s !important;\\s*transition-duration: 0s !important;\\s*transition-delay: 0s !important;";
    expect(motion).toMatch(new RegExp(`\\.no-motion, \\.no-motion \\*, \\.no-motion \\*::before, \\.no-motion \\*::after ${instant}`));
    expect(motion).toMatch(new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{\\s*\\*, \\*::before, \\*::after ${instant}`));
  });

  it("falls back to opacity and translate for the blur reveal on WebKit and in software rendering", () => {
    const frames = keyframes(motion);
    expect(frames.get("reveal")).toContain("blur(");
    expect(frames.get("reveal-plain")).toBeDefined();
    expect(frames.get("reveal-plain")).not.toContain("filter");
    expect(motion).toMatch(/\.platform-webkit, \.render-software\s*\{\s*--reveal: reveal-plain;/);
    expect(motion).toMatch(/@supports not \(filter: blur\(1px\)\)/);
  });
});

describe("offline", () => {
  it("loads fonts and images only from the app itself", () => {
    for (const f of cssFiles) {
      const text = css(f);
      expect(text, f).not.toMatch(/@import|https?:\/\//);
      for (const m of text.matchAll(/url\(\s*["']?([^"')]+)/g)) {
        expect(m[1], `${f}: ${m[1]}`).toMatch(/^(\.\.\/assets\/fonts\/[\w-]+\.woff2|data:image\/svg\+xml)/);
      }
    }
  });
});

describe("contrast of small text", () => {
  const tokens = css("tokens.css");
  const hex = (name: string) => tokens.match(new RegExp(`${name}: *(#[0-9A-Fa-f]{6})`))![1];
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

  it("keeps labels and placeholders at AA on the surfaces they sit on", () => {
    expect(ratio(hex("--text-dim"), hex("--bg"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex("--text-dim"), hex("--ink"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex("--text-dim-raised"), hex("--panel"))).toBeGreaterThanOrEqual(4.5);
    // Placeholders in fields on --panel use the raised tone.
    expect(css("skills.css")).toMatch(/\.skill-text::placeholder, \.skill-input::placeholder \{ color: var\(--text-dim-raised\); \}/);
  });

  // Each theme block overrides the dark tokens it changes; the rest fall through from :root.
  const block = (selector: string) => {
    const at = tokens.indexOf(`${selector} {`);
    return at < 0 ? "" : tokens.slice(at, tokens.indexOf("}", at));
  };
  const themeHex = (theme: "dark" | "light" | "winter", name: string): string => {
    const own = theme === "dark" ? null : block(`:root[data-theme="${theme}"]`).match(new RegExp(`${name}: *(#[0-9A-Fa-f]{6})`));
    return own ? own[1] : hex(name);
  };

  it.each(["dark", "light", "winter"] as const)("keeps text, accents and the blue button readable (AA) in the %s theme", (theme) => {
    const t = (name: string) => themeHex(theme, name);
    const pairs: Array<[string, string]> = [
      ["--text", "--bg"], ["--text-muted", "--bg"], ["--text-muted", "--panel"], ["--text-muted", "--ink"],
      ["--text-dim", "--bg"], ["--text-dim", "--ink"], ["--text-dim-raised", "--panel"],
      // Accents carry meaning as text: links, code, errors, states.
      ...(["--blue", "--green", "--red", "--brass", "--code"] as const).flatMap((a) => [[a, "--bg"], [a, "--panel"], [a, "--ink"]] as Array<[string, string]>),
      // The filled blue button: its label and its key hint.
      ["--bg", "--blue"], ["--on-blue-hint", "--blue"],
    ];
    const low = pairs
      .map(([fg, bg]) => ({ pair: `${fg} on ${bg}`, r: ratio(t(fg), t(bg)) }))
      .filter((p) => p.r < 4.5)
      .map((p) => `${p.pair}: ${p.r.toFixed(2)}`);
    expect(low).toEqual([]);
  });
});
