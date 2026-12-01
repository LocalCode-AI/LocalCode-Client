import { signal } from "@preact/signals";

// The app's look: Dark (the original), Light, or Winter (a festive night palette with snow that
// reacts to the pointer). With no choice made, Winter comes by itself in the holiday season and
// Dark the rest of the year; a choice, once made, stays.

export type Theme = "dark" | "light" | "winter";
export const THEMES: Theme[] = ["dark", "light", "winter"];
export const THEME_LABEL: Record<Theme, string> = { dark: "Dark", light: "Light", winter: "Winter" };

const THEME_KEY = "localcode.theme";
const SNOW_KEY = "localcode.snow";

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

/** The stored choice, else the season's default. */
export function initialTheme(now = new Date()): Theme {
  const stored = read(THEME_KEY);
  if (stored && (THEMES as string[]).includes(stored)) return stored as Theme;
  return holidaySeason(now) ? "winter" : "dark";
}

export const theme = signal<Theme>(initialTheme());
/** Snowfall in the Winter theme; on unless turned off. */
export const snow = signal<boolean>(read(SNOW_KEY) !== "off");

/** Puts the theme on the page (html[data-theme]) so the tokens follow; before the first paint at start. */
export function applyTheme(t: Theme = theme.value): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = t;
}

export function setTheme(t: Theme): void {
  theme.value = t;
  write(THEME_KEY, t);
  applyTheme(t);
}

export function setSnow(on: boolean): void {
  snow.value = on;
  write(SNOW_KEY, on ? "on" : "off");
}
