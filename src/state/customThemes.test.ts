// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  AA, BASE_COLORS, cleanName, contrast, contrastIssues, customThemes, deriveTokens, FILE_MAX, inkOf, loadThemes, mix, normalizeHex,
  parseTheme, parseThemeFile, ratioText, readable, themeFile, themeFileName, uniqueName, type ThemeColors,
} from "./customThemes";
import {
  activeBase, activeCustom, applyTheme, createTheme, customChoice, deleteTheme, duplicateTheme, importTheme, initialTheme, renameTheme,
  setTheme, setThemeColor, setThemeSnow, snowing, theme, THEMES, TOO_MANY,
} from "./theme";

const root = () => document.documentElement;
const token = (name: string) => root().style.getPropertyValue(name);

beforeEach(() => {
  localStorage.clear();
  customThemes.value = [];
  setTheme("dark");
});

describe("colours", () => {
  it("takes hex values only, short or long, in any case", () => {
    expect(normalizeHex("#5fa8ff")).toBe("#5FA8FF");
    expect(normalizeHex(" #abc ")).toBe("#AABBCC");
    for (const bad of ["5FA8FF", "#5FA8F", "#GGGGGG", "red", "rgb(1,2,3)", "#5FA8FF; background: url(x)", "", 12, null, {}]) {
      expect(normalizeHex(bad), String(bad)).toBeNull();
    }
  });

  it("measures contrast as WCAG does", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBe(1);
    expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#808080");
    expect(ratioText(4.49)).toBe("4.4:1");
  });

  it("finds the nearest readable colour, toward white on dark ground and black on light", () => {
    const dark = readable("#303030", ["#0D1015"])!;
    expect(contrast(dark, "#0D1015")).toBeGreaterThanOrEqual(AA);
    expect(readable("#E0E0E0", ["#FBFAF8"])!).not.toBe("#E0E0E0");
    expect(contrast(readable("#E0E0E0", ["#FBFAF8"])!, "#FBFAF8")).toBeGreaterThanOrEqual(AA);
    // Mid grey ground and paper at once: nothing reads on both, so the surfaces have to change.
    expect(readable("#888888", ["#777777", "#FFFFFF", "#000000"])).toBeNull();
  });
});

describe("derived tokens", () => {
  it.each(THEMES)("starts a copy of %s readable everywhere, close to the original", (base) => {
    const t = { base, colors: BASE_COLORS[base] };
    expect(contrastIssues(t.colors)).toEqual([]);
    const d = deriveTokens(t);
    const ink = d["--ink"];
    // The pairs the app's own contrast test checks (motion.test.ts), now on the derived tokens.
    const pairs: Array<[string, string]> = [
      ["--text", "--bg"], ["--text-muted", "--bg"], ["--text-muted", "--panel"], ["--text-dim", "--bg"], ["--text-dim-raised", "--panel"],
      ["--rose", "--bg"], ["--code", "--panel"], ["--on-blue-hint", "--blue"], ["--bg", "--blue"],
    ];
    for (const [fg, bg] of pairs) expect(contrast(d[fg], d[bg]), `${base}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(AA);
    expect(contrast(d["--text-dim"], ink)).toBeGreaterThanOrEqual(AA);
    for (const [name, value] of Object.entries(d)) expect(value, name).toMatch(/^(#[0-9A-F]{6}|rgb\(\d+ \d+ \d+ \/ \.\d+\)|\d+ \d+ \d+)$/);
  });

  it("works the hover, the dim tones and the floating surface out from your colours", () => {
    const colors: ThemeColors = { ...BASE_COLORS.dark, bg: "#101820", panel: "#203040", muted: "#9AA4B0" };
    const d = deriveTokens({ base: "dark", colors });
    expect(d["--bg"]).toBe("#101820");
    expect(d["--ink"]).toBe(inkOf(colors));
    expect(d["--ink"]).not.toBe(colors.bg);
    expect(d["--hover"]).not.toBe(colors.bg);
    expect(d["--fg-rgb"]).toMatch(/^\d+ \d+ \d+$/);
    expect(contrast(d["--text-dim"], colors.bg)).toBeGreaterThanOrEqual(AA);
    // Paper: the floating surface is lighter than the ground, the scrim stays dark and soft.
    const light = deriveTokens({ base: "light", colors: BASE_COLORS.light });
    expect(contrast(light["--ink"], "#FFFFFF")).toBeLessThan(1.05);
    expect(light["--scrim"]).toMatch(/\/ \.28\)$/);
  });

  it("keeps the dim text readable even when the muted colour you chose is not", () => {
    const d = deriveTokens({ base: "dark", colors: { ...BASE_COLORS.dark, muted: "#2A2E36" } });
    expect(contrast(d["--text-dim"], BASE_COLORS.dark.bg)).toBeGreaterThanOrEqual(AA);
    expect(contrast(d["--text-dim-raised"], BASE_COLORS.dark.panel)).toBeGreaterThanOrEqual(AA);
  });
});

describe("the contrast check", () => {
  it("warns about each text colour below AA, says where, and suggests one that passes", () => {
    const colors = { ...BASE_COLORS.dark, muted: "#4A4E56", blue: "#1C4F8F" };
    const issues = contrastIssues(colors);
    expect(issues.map((x) => x.key)).toEqual(["muted", "blue"]);
    for (const x of issues) {
      expect(x.ratio).toBeLessThan(AA);
      expect(["bg", "panel", "ink"]).toContain(x.on);
      expect(x.suggestion).toBeTruthy();
      for (const s of [colors.bg, colors.panel, inkOf(colors)]) expect(contrast(x.suggestion!, s)).toBeGreaterThanOrEqual(AA);
    }
    // Taking the suggestions clears the warnings.
    const fixed = { ...colors, ...Object.fromEntries(issues.map((x) => [x.key, x.suggestion!])) };
    expect(contrastIssues(fixed)).toEqual([]);
  });

  it("has no suggestion when the surfaces themselves are the problem", () => {
    const issues = contrastIssues({ ...BASE_COLORS.dark, bg: "#000000", panel: "#FFFFFF", text: "#777777" });
    expect(issues.find((x) => x.key === "text")?.suggestion).toBeNull();
  });
});

describe("the theme file", () => {
  it("round-trips through export and import: name, base, snow and the nine colours, nothing else", () => {
    const t = { id: "t_abcdef12", name: "Harbor", base: "winter" as const, snow: true, colors: { ...BASE_COLORS.winter, blue: "#55AAFF" } };
    const text = themeFile(t);
    expect(JSON.parse(text)).toEqual({ name: "Harbor", base: "winter", snow: true, colors: t.colors });
    expect(text).not.toContain("t_abcdef12");
    const back = parseThemeFile(text);
    expect(back).toEqual({ ok: true, theme: { name: "Harbor", base: "winter", snow: true, colors: t.colors } });
  });

  it("fills missing colours from the base, ignores what it does not know and reads the terminal's contrast base as dark", () => {
    const p = parseTheme({ name: "Ink", base: "light", colors: { blue: "#123" }, extra: "<script>", run: "rm -rf /" });
    expect(p).toEqual({ ok: true, theme: { name: "Ink", base: "light", snow: false, colors: { ...BASE_COLORS.light, blue: "#112233" } } });
    expect(parseTheme({ name: "Bold", base: "contrast" })).toMatchObject({ ok: true, theme: { base: "dark" } });
    expect(parseTheme({ colors: {} })).toMatchObject({ ok: true, theme: { name: "Imported theme", base: "dark" } });
  });

  it("refuses anything that is not a colour, an unknown base, or not a theme at all", () => {
    expect(parseTheme({ name: "x", colors: { bg: "url(javascript:alert(1))" } })).toEqual({ ok: false, error: "colors.bg is not a hex colour like #5FA8FF." });
    expect(parseTheme({ name: "x", colors: { text: "red" } })).toMatchObject({ ok: false });
    expect(parseTheme({ name: "x", colors: { blue: { toString: "#fff" } } })).toMatchObject({ ok: false });
    expect(parseTheme({ name: "x", colors: ["#fff"] })).toMatchObject({ ok: false });
    expect(parseTheme({ name: "x", base: "neon" })).toEqual({ ok: false, error: "The base must be dark, light or winter." });
    expect(parseTheme([1, 2])).toMatchObject({ ok: false });
    expect(parseThemeFile("{not json")).toEqual({ ok: false, error: "This file is not valid JSON." });
    expect(parseThemeFile(" ".repeat(FILE_MAX + 1))).toEqual({ ok: false, error: "This file is too big to be a theme." });
    // A prototype key in the file changes nothing.
    const p = parseThemeFile('{"name":"p","colors":{"__proto__":{"bg":"#000000"}},"__proto__":{"snow":true}}');
    expect(p).toMatchObject({ ok: true, theme: { snow: false, colors: BASE_COLORS.dark } });
    expect(({} as Record<string, unknown>).bg).toBeUndefined();
  });

  it("shows a name on one line, without control or direction characters", () => {
    expect(cleanName("  Night\n\u001b[31mRed\u202E ")).toBe("Night [31mRed");
    expect(cleanName("x".repeat(80))).toHaveLength(40);
    expect(cleanName(42)).toBe("");
    expect(themeFileName('a/b:c*"d"')).toBe("abcd.json");
    expect(themeFileName("...")).toBe("theme.json");
  });

  it("matches the example theme in the README", () => {
    const readme = Object.values(import.meta.glob("../../README.md", { query: "?raw", import: "default", eager: true }))[0] as string;
    const json = readme.match(/<!-- theme-example -->\s*```json\r?\n([\s\S]*?)```/)?.[1];
    expect(json, "README has an example theme").toBeTruthy();
    expect(parseThemeFile(json!)).toMatchObject({ ok: true });
  });
});

describe("your themes", () => {
  it("creates one from a built-in theme, puts it in use and shows its colours on the app", () => {
    const t = createTheme("light");
    if (typeof t === "string") throw new Error(t);
    expect(t.name).toBe("My theme");
    expect(theme.value).toBe(customChoice(t.id));
    expect(activeCustom.value?.id).toBe(t.id);
    expect(activeBase.value).toBe("light");
    expect(root().dataset.theme).toBe("light");
    expect(token("--bg")).toBe(BASE_COLORS.light.bg);
    expect(token("color-scheme")).toBe("light");
    expect(localStorage.getItem("localcode.theme")).toBe(customChoice(t.id));
  });

  it("shows a colour change at once and keeps it", () => {
    const t = createTheme("dark") as { id: string };
    setThemeColor(t.id, "blue", "#3366FF");
    expect(token("--blue")).toBe("#3366FF");
    expect(loadThemes()[0].colors.blue).toBe("#3366FF");
  });

  it("goes back to the built-in tokens when a built-in theme is chosen", () => {
    createTheme("winter");
    setTheme("light");
    expect(root().dataset.theme).toBe("light");
    expect(token("--bg")).toBe("");
    expect(token("color-scheme")).toBe("");
  });

  it("renames, keeping names apart, and keeps the old name for an empty one", () => {
    const a = createTheme("dark") as { id: string };
    const b = createTheme("dark") as { id: string; name: string };
    expect(b.name).toBe("My theme 2");
    expect(renameTheme(a.id, "  Harbor  ")).toBe("Harbor");
    expect(renameTheme(b.id, "harbor")).toBe("harbor 2");
    expect(renameTheme(a.id, "   ")).toBe("Harbor");
    expect(uniqueName("x".repeat(40), ["x".repeat(40)])).toHaveLength(40);
  });

  it("duplicates into a theme of its own, in use", () => {
    const a = createTheme("dark") as { id: string };
    setThemeColor(a.id, "red", "#FF0000");
    const b = duplicateTheme(a.id) as { id: string; name: string; colors: ThemeColors };
    expect(b.id).not.toBe(a.id);
    expect(b.name).toBe("My theme copy");
    expect(b.colors.red).toBe("#FF0000");
    expect(activeCustom.value?.id).toBe(b.id);
  });

  it("deletes one; the one in use hands over to the theme it was made from", () => {
    const a = createTheme("light") as { id: string };
    deleteTheme(a.id);
    expect(customThemes.value).toEqual([]);
    expect(theme.value).toBe("light");
    expect(token("--bg")).toBe("");
  });

  it("snows with its own switch, whatever the base", () => {
    const a = createTheme("dark") as { id: string };
    expect(snowing.value).toBe(false);
    setThemeSnow(a.id, true);
    expect(snowing.value).toBe(true);
    expect(token("--snow")).toMatch(/^\d+ \d+ \d+$/);
  });

  it("imports a file as a new theme in use, and says why it refuses one", () => {
    const t = importTheme(JSON.stringify({ name: "Harbor", base: "dark", colors: { blue: "#3366FF" } }));
    expect(typeof t).toBe("object");
    expect(token("--blue")).toBe("#3366FF");
    expect(importTheme("[]")).toBe("This is not a theme: it needs a name, a base and colors.");
    expect(customThemes.value).toHaveLength(1);
  });

  it("stops at fifty themes", () => {
    for (let i = 0; i < 50; i++) createTheme("dark");
    expect(createTheme("dark")).toBe(TOO_MANY);
    expect(importTheme("{}")).toBe(TOO_MANY);
  });

  it("starts in your theme after a restart, before the first paint, and falls back when it is gone", () => {
    const a = createTheme("winter") as { id: string };
    root().removeAttribute("style");
    root().dataset.theme = "dark";
    applyTheme(initialTheme(new Date(2026, 6, 1)));
    expect(root().dataset.theme).toBe("winter");
    expect(token("--bg")).toBe(BASE_COLORS.winter.bg);
    localStorage.setItem("localcode.themes", "[]");
    customThemes.value = loadThemes();
    expect(initialTheme(new Date(2026, 6, 1))).toBe("dark");
    expect(a.id).toMatch(/^t_/);
  });

  it("leaves out stored themes that do not check out", () => {
    localStorage.setItem("localcode.themes", JSON.stringify([
      { id: "t_good0001", name: "Good", base: "dark", snow: false, colors: BASE_COLORS.dark },
      { id: "../../x", name: "Bad id", base: "dark", colors: {} },
      { id: "t_badcolor", name: "Bad colour", base: "dark", colors: { bg: "nope" } },
      { id: "t_good0001", name: "Twice", base: "dark", colors: {} },
      "text",
    ]));
    expect(loadThemes().map((t) => t.name)).toEqual(["Good"]);
    localStorage.setItem("localcode.themes", "{broken");
    expect(loadThemes()).toEqual([]);
  });
});
