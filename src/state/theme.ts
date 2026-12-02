import { computed, signal } from "@preact/signals";
import {
  BASE_COLORS, customThemes, deriveTokens, findTheme, isLight, newThemeId, parseThemeFile, saveThemes, THEMES_MAX, TOKEN_NAMES, uniqueName,
  type Base, type ColorKey, type CustomTheme,
} from "./customThemes";

// The app's look: Dark (the original), Light, or Winter (a festive night palette with snow that
// reacts to the pointer), or one of your own (customThemes.ts). With no choice made, Winter comes
// by itself in the holiday season and Dark the rest of the year; a choice, once made, stays.

export type Theme = Base;
export const THEMES: Theme[] = ["dark", "light", "winter"];
export const THEME_LABEL: Record<Theme, string> = { dark: "Dark", light: "Light", winter: "Winter" };
/** A built-in theme, or one of yours as `custom:<id>`. */
export type ThemeChoice = Theme | `custom:${string}`;

const THEME_KEY = "localcode.theme";
const SNOW_KEY = "localcode.snow";
const CUSTOM = "custom:";

/** December, and the first days of January up to Epiphany (6 January). */
export function holidaySeason(now = new Date()): boolean {
  const m = now.getMonth(), d = now.getDate();
  return m === 11 || (m === 0 && d <= 6);
}

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* not kept: the next start picks the default */ }
};

/** Your theme behind a choice, if it is one of yours and still there. */
export const customOf = (t: string): CustomTheme | undefined => (t.startsWith(CUSTOM) ? findTheme(t.slice(CUSTOM.length)) : undefined);
export const customChoice = (id: string): ThemeChoice => `${CUSTOM}${id}`;

/** The stored choice, else the season's default; one of your themes that is gone falls back to its season too. */
export function initialTheme(now = new Date()): ThemeChoice {
  const stored = read(THEME_KEY);
  if (stored && (THEMES as string[]).includes(stored)) return stored as Theme;
  if (stored && customOf(stored)) return stored as ThemeChoice;
  return holidaySeason(now) ? "winter" : "dark";
}

export const theme = signal<ThemeChoice>(initialTheme());
/** Snowfall in the Winter theme; on unless turned off. */
export const snow = signal<boolean>(read(SNOW_KEY) !== "off");

/** The theme in use when it is one of yours. */
export const activeCustom = computed<CustomTheme | undefined>(() => customOf(theme.value));
/** The built-in theme in use, or the one yours is made from. */
export const activeBase = computed<Theme>(() => activeCustom.value?.base ?? (THEMES.includes(theme.value as Theme) ? (theme.value as Theme) : "dark"));
/** Whether it snows: Winter with snowfall on, or one of yours with its own snowfall on. */
export const snowing = computed<boolean>(() => {
  const own = activeCustom.value;
  return own ? own.snow : theme.value === "winter" && snow.value;
});

/**
 * Puts the theme on the page so the tokens follow; before the first paint at start. A built-in one
 * is html[data-theme]; one of yours is its base's data-theme plus its colours on the root element.
 */
export function applyTheme(t: ThemeChoice = theme.value): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const own = customOf(t);
  root.dataset.theme = own?.base ?? (THEMES.includes(t as Theme) ? t : "dark");
  if (own) {
    for (const [name, value] of Object.entries(deriveTokens(own))) root.style.setProperty(name, value);
    // Scrollbars, fields and the caret follow your ground, whatever the base.
    root.style.setProperty("color-scheme", isLight(own.colors.bg) ? "light" : "dark");
  } else {
    for (const name of [...TOKEN_NAMES, "color-scheme"]) root.style.removeProperty(name);
  }
}

export function setTheme(t: ThemeChoice): void {
  theme.value = t;
  write(THEME_KEY, t);
  applyTheme(t);
}

export function setSnow(on: boolean): void {
  snow.value = on;
  write(SNOW_KEY, on ? "on" : "off");
}

// ── Your themes ────────────────────────────────────────────────────────────

const names = () => customThemes.value.map((t) => t.name);
const tooMany = () => customThemes.value.length >= THEMES_MAX;
export const TOO_MANY = `You have ${THEMES_MAX} themes. Delete one to make room.`;

/** Changes one of your themes, and shows the change at once when it is in use. */
function update(id: string, change: (t: CustomTheme) => CustomTheme): void {
  saveThemes(customThemes.value.map((t) => (t.id === id ? change(t) : t)));
  if (theme.value === customChoice(id)) applyTheme();
}

/** Adds a theme and puts it in use. */
function add(t: Omit<CustomTheme, "id">): CustomTheme {
  const made: CustomTheme = { ...t, id: newThemeId(), name: uniqueName(t.name, names()) };
  saveThemes([...customThemes.value, made]);
  setTheme(customChoice(made.id));
  return made;
}

/** A new theme from a built-in one, in use at once so you see what you change. */
export function createTheme(base: Theme): CustomTheme | string {
  if (tooMany()) return TOO_MANY;
  return add({ name: "My theme", base, snow: base === "winter", colors: { ...BASE_COLORS[base] } });
}

export function duplicateTheme(id: string): CustomTheme | string {
  const t = findTheme(id);
  if (!t) return "This theme is gone.";
  if (tooMany()) return TOO_MANY;
  return add({ name: `${t.name} copy`, base: t.base, snow: t.snow, colors: { ...t.colors } });
}

/** Renames a theme; an empty name keeps the old one. The name it got, or null. */
export function renameTheme(id: string, name: string): string | null {
  const t = findTheme(id);
  if (!t) return null;
  const next = uniqueName(name.trim() ? name : t.name, names(), t.name);
  update(id, (x) => ({ ...x, name: next }));
  return next;
}

export function setThemeColor(id: string, key: ColorKey, hex: string): void {
  update(id, (t) => ({ ...t, colors: { ...t.colors, [key]: hex } }));
}

export function setThemeSnow(id: string, on: boolean): void {
  update(id, (t) => ({ ...t, snow: on }));
}

/** Deletes a theme; when it was in use, the theme it was made from takes over. */
export function deleteTheme(id: string): void {
  const t = findTheme(id);
  if (!t) return;
  const inUse = theme.value === customChoice(id);
  saveThemes(customThemes.value.filter((x) => x.id !== id));
  if (inUse) setTheme(t.base);
}

/** A theme from a file's text, added and in use; an error sentence when the file is not a theme. */
export function importTheme(text: string): CustomTheme | string {
  const p = parseThemeFile(text);
  if (!p.ok) return p.error;
  if (tooMany()) return TOO_MANY;
  return add(p.theme);
}
