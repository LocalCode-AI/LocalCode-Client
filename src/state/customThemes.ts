import { signal } from "@preact/signals";

// Your own themes: a name, the built-in theme they start from (its material, its seasonal touches)
// and the colours that matter. Everything else (hover, the dim text tones, the floating surface,
// the scrim, the label on the blue button) is worked out from those, and kept readable.
//
// The file format is shared with the terminal (README, "Themes"): { name, base, colors, snow }.
// Only colour values come in: every colour must be a hex value, everything else in a file is
// ignored, and nothing from it is ever run or put into the page as markup.

export type Base = "dark" | "light" | "winter";
export const BASES: Base[] = ["dark", "light", "winter"];

/** The colours you choose, in the editor's order. */
export const COLOR_KEYS = ["bg", "panel", "text", "muted", "border", "blue", "green", "red", "brass"] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];
export type ThemeColors = Record<ColorKey, string>;

export const COLOR_LABEL: Record<ColorKey, string> = {
  bg: "Background", panel: "Surfaces", text: "Text", muted: "Muted text", border: "Lines",
  blue: "Blue", green: "Green", red: "Red", brass: "Brass",
};
export const COLOR_HINT: Record<ColorKey, string> = {
  bg: "The window behind everything",
  panel: "Fields, switches and the floating cards",
  text: "What you read",
  muted: "Hints, labels and quieter text",
  border: "Dividers and frames",
  blue: "Active, running, focus",
  green: "Done and added",
  red: "Errors and deleting",
  brass: "Waits for you",
};

export interface CustomTheme {
  id: string;
  name: string;
  base: Base;
  /** Snowfall over the app with this theme. */
  snow: boolean;
  colors: ThemeColors;
}

/** The built-in themes' colours (tokens.css), where a new theme starts. */
export const BASE_COLORS: Record<Base, ThemeColors> = {
  dark: { bg: "#0D1015", panel: "#1C1E24", text: "#D3D5DA", muted: "#A2A7B0", border: "#2A2E36", blue: "#5FA8FF", green: "#8CD39B", red: "#EE7D7D", brass: "#E0B868" },
  light: { bg: "#FBFAF8", panel: "#EFEEEA", text: "#2A2D33", muted: "#50555E", border: "#E3E1DB", blue: "#1B64C6", green: "#22753B", red: "#C13A3A", brass: "#8E600F" },
  winter: { bg: "#0A111E", panel: "#18233A", text: "#D7E0EE", muted: "#A7B4C8", border: "#233049", blue: "#7CC4FF", green: "#7FD3A0", red: "#F2737C", brass: "#F3C66C" },
};
/** The accents you do not choose, taken from the base and kept readable on your surfaces. */
const BASE_EXTRA: Record<Base, { rose: string; code: string }> = {
  dark: { rose: "#EE98AE", code: "#C9B6E8" },
  light: { rose: "#AC3A5D", code: "#6A47B3" },
  winter: { rose: "#F29BB5", code: "#CDB8F0" },
};

export const NAME_MAX = 40;
export const THEMES_MAX = 50;
/** A theme file is a few hundred bytes; anything far bigger is not one. */
export const FILE_MAX = 64 * 1024;
/** WCAG AA for text. */
export const AA = 4.5;

// ── Colour arithmetic ──────────────────────────────────────────────────────

/** `#abc` or `#AABBCC` (any case, spaces around) as `#AABBCC`; anything else is null. */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : null;
}

const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hexOf = (rgb: number[]): string => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();

/** `a` moved `t` (0 to 1) of the way to `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = rgbOf(a), y = rgbOf(b);
  return hexOf(x.map((v, i) => v + (y[i] - v) * t));
}

/** "236 237 239", for the tokens written as channels (rgb(var(--fg-rgb) / .04)). */
export const channels = (hex: string): string => rgbOf(hex).join(" ");

/** Relative luminance (WCAG). */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const isLight = (bg: string): boolean => luminance(bg) > 0.4;

const worst = (fg: string, surfaces: string[]): number => Math.min(...surfaces.map((s) => contrast(fg, s)));

/**
 * `fg`, or the nearest colour toward white (on dark surfaces) or black (on light ones) that reads
 * at AA on all of `surfaces`; null when even that does not (surfaces both light and dark).
 */
export function readable(fg: string, surfaces: string[], target = AA): string | null {
  if (worst(fg, surfaces) >= target) return fg;
  const dark = surfaces.reduce((n, s) => n + luminance(s), 0) / surfaces.length < 0.18;
  const end = dark ? "#FFFFFF" : "#000000";
  for (let t = 0.02; t <= 1.0001; t += 0.02) {
    const c = mix(fg, end, t);
    if (worst(c, surfaces) >= target) return c;
  }
  return null;
}
/** As readable(), but never gives up: the best it found. */
const keepReadable = (fg: string, surfaces: string[], target = AA) =>
  readable(fg, surfaces, target) ?? mix(fg, surfaces.every((s) => !isLight(s)) ? "#FFFFFF" : "#000000", 1);

// ── Tokens ─────────────────────────────────────────────────────────────────

/** The floating surface (composer, menus, dialogs): a step between ground and fields, white on paper. */
export const inkOf = (c: ThemeColors): string => (isLight(c.bg) ? mix(c.bg, "#FFFFFF", 0.85) : mix(c.bg, c.panel, 0.45));

/**
 * Every colour token of the app for a theme, as CSS custom properties. The material's shadow and
 * light edge come from the base theme's own block (data-theme), so they are not here.
 */
export function deriveTokens(t: Pick<CustomTheme, "base" | "colors">): Record<string, string> {
  const c = t.colors;
  const light = isLight(c.bg);
  const textBright = mix(c.text, light ? "#000000" : "#FFFFFF", 0.5);
  const ink = inkOf(c);
  const fg = channels(textBright);
  const extra = BASE_EXTRA[t.base];
  return {
    "--bg": c.bg,
    "--panel": c.panel,
    "--text-bright": textBright,
    "--text": c.text,
    "--text-muted": c.muted,
    // The two small-text tones stay at AA on what they sit on, whatever the colours.
    "--text-dim-raised": keepReadable(mix(c.muted, c.panel, 0.25), [c.panel]),
    "--text-dim": keepReadable(mix(c.muted, c.bg, 0.3), [c.bg, ink]),
    "--text-faint": mix(c.muted, c.bg, 0.5),
    "--text-ghost": mix(c.muted, c.bg, 0.7),
    "--blue": c.blue,
    "--blue-soft": mix(c.blue, textBright, 0.4),
    "--blue-dim": mix(c.blue, c.bg, light ? 0.82 : 0.74),
    "--green": c.green,
    "--red": c.red,
    "--brass": c.brass,
    "--rose": keepReadable(extra.rose, [c.bg, c.panel, ink]),
    "--code": keepReadable(extra.code, [c.bg, c.panel, ink]),
    "--border": c.border,
    "--hover": mix(c.bg, c.text, light ? 0.04 : 0.045),
    "--ink": ink,
    "--ink-edge": `rgb(${fg} / ${light ? ".09" : ".08"})`,
    "--ghost": `rgb(${fg} / ${light ? ".04" : ".035"})`,
    "--fg-rgb": fg,
    "--scrim": light ? `rgb(${channels(mix(c.text, "#000000", 0.3))} / .28)` : `rgb(${channels(mix(c.bg, "#000000", 0.6))} / .62)`,
    "--on-blue-hint": keepReadable(mix(c.blue, c.bg, 0.8), [c.blue]),
    // Snow: frost white on dark grounds; on paper a soft blue grey, or it would not show.
    "--snow": channels(light ? mix(c.blue, c.muted, 0.5) : mix(textBright, "#FFFFFF", 0.5)),
    "--candle": c.brass,
  };
}

/** The token names deriveTokens() sets, so a switch back to a built-in theme can take them all away. */
export const TOKEN_NAMES = Object.keys(deriveTokens({ base: "dark", colors: BASE_COLORS.dark }));

// ── Contrast check ─────────────────────────────────────────────────────────

export type Surface = "bg" | "panel" | "ink";
export const SURFACE_LABEL: Record<Surface, string> = { bg: "the background", panel: "surfaces", ink: "floating cards" };

export interface ContrastIssue {
  key: ColorKey;
  /** The surface it reads worst on, and how well. */
  on: Surface;
  ratio: number;
  /** The nearest colour that passes everywhere, or null when the surfaces need to change instead. */
  suggestion: string | null;
}

/** Text colours that fall below AA on the ground, the surfaces or the floating cards. */
export function contrastIssues(c: ThemeColors): ContrastIssue[] {
  const surfaces: Record<Surface, string> = { bg: c.bg, panel: c.panel, ink: inkOf(c) };
  const out: ContrastIssue[] = [];
  // Accents carry meaning as text too; blue also fills the button whose label is the background.
  for (const key of ["text", "muted", "blue", "green", "red", "brass"] as const) {
    let on: Surface = "bg", ratio = Infinity;
    for (const s of ["bg", "panel", "ink"] as const) {
      const r = contrast(c[key], surfaces[s]);
      if (r < ratio) { ratio = r; on = s; }
    }
    if (ratio >= AA) continue;
    out.push({ key, on, ratio, suggestion: readable(c[key], Object.values(surfaces)) });
  }
  return out;
}

/** "3.2:1", rounded down so a pass is never shown for a fail. */
export const ratioText = (r: number): string => `${(Math.floor(r * 10) / 10).toFixed(1)}:1`;

// ── Validation and the file format ─────────────────────────────────────────

/** A name as it may be shown: one line, no control or direction characters, at most NAME_MAX. */
export function cleanName(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export type Parsed = { ok: true; theme: Omit<CustomTheme, "id"> } | { ok: false; error: string };

/**
 * A theme from its JSON form (a file, or what this window stored). Missing colours come from the
 * base; a colour that is not a hex value refuses the whole theme, as does a base that is not known.
 * The terminal's "contrast" base is dark here.
 */
export function parseTheme(data: unknown): Parsed {
  if (!isRecord(data)) return { ok: false, error: "This is not a theme: it needs a name, a base and colors." };
  const baseRaw = own(data, "base") ? data.base : "dark";
  const base = baseRaw === "contrast" ? "dark" : baseRaw;
  if (typeof base !== "string" || !(BASES as string[]).includes(base)) return { ok: false, error: "The base must be dark, light or winter." };
  const colors: ThemeColors = { ...BASE_COLORS[base as Base] };
  if (own(data, "colors")) {
    if (!isRecord(data.colors)) return { ok: false, error: "colors must be a list of hex colours." };
    for (const key of COLOR_KEYS) {
      if (!own(data.colors, key)) continue;
      const hex = normalizeHex(data.colors[key]);
      if (!hex) return { ok: false, error: `colors.${key} is not a hex colour like #5FA8FF.` };
      colors[key] = hex;
    }
  }
  return {
    ok: true,
    theme: { name: cleanName(data.name) || "Imported theme", base: base as Base, snow: data.snow === true, colors },
  };
}

/** A theme file's text, checked; the size is checked before anything is parsed. */
export function parseThemeFile(text: string): Parsed {
  if (text.length > FILE_MAX) return { ok: false, error: "This file is too big to be a theme." };
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { ok: false, error: "This file is not valid JSON." }; }
  return parseTheme(data);
}

/** The file you export: the shared format, colours only. */
export function themeFile(t: CustomTheme): string {
  const colors: Partial<ThemeColors> = {};
  for (const key of COLOR_KEYS) colors[key] = t.colors[key];
  return `${JSON.stringify({ name: t.name, base: t.base, snow: t.snow, colors }, null, 2)}\n`;
}

/** A file name for the export: the theme's name without anything a file system refuses. */
export function themeFileName(name: string): string {
  const stem = cleanName(name).replace(/[\\/:*?"<>|]/g, "").replace(/^[.\s]+|[.\s]+$/g, "");
  return `${stem || "theme"}.json`;
}

// ── Stored in this window ──────────────────────────────────────────────────

const KEY = "localcode.themes";
const ID = /^t_[a-z0-9]{6,16}$/;

const read = (): string | null => {
  try { return localStorage.getItem(KEY); } catch { return null; }
};

/** The stored themes; anything that does not check out is left out. */
export function loadThemes(): CustomTheme[] {
  let raw: unknown;
  try { raw = JSON.parse(read() ?? "[]"); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const out: CustomTheme[] = [];
  for (const item of raw.slice(0, THEMES_MAX)) {
    if (!isRecord(item) || typeof item.id !== "string" || !ID.test(item.id) || out.some((t) => t.id === item.id)) continue;
    const p = parseTheme(item);
    if (p.ok) out.push({ id: item.id, ...p.theme });
  }
  return out;
}

export const customThemes = signal<CustomTheme[]>(loadThemes());

export function saveThemes(list: CustomTheme[]): void {
  customThemes.value = list;
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* not kept: they last until the window closes */ }
}

export function newThemeId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `t_${[...bytes].map((b) => (b % 36).toString(36)).join("")}${Date.now().toString(36).slice(-4)}`;
}

/** `name`, or `name 2`, `name 3`… when another theme has it already. */
export function uniqueName(name: string, taken: string[], except?: string): string {
  const used = new Set(taken.filter((n) => n !== except).map((n) => n.toLowerCase()));
  const base = cleanName(name) || "My theme";
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`;
    const next = `${base.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

export const findTheme = (id: string): CustomTheme | undefined => customThemes.value.find((t) => t.id === id);
