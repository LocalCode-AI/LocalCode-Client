import type { ITheme, Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { activeTerm, onTermData, termAttach, termResize, termSelection, termWrite } from "../state/terminal";

// The drawn side of the terminal panel: one xterm.js terminal per tab, kept for as long as the tab
// lives (hiding the panel or switching chats keeps scrollback, selection and size). xterm.js is MIT
// and bundled with the app; it loads with the first terminal, not with the app.

/** Selection sent to the chat at most this long. */
export const SELECTION_MAX = 20_000;

interface View {
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  /** The last piece of output drawn; anything up to it is on screen already. */
  seq: number;
  /** Output that came while the backlog was on its way. */
  early: Array<{ seq: number; data: string }> | null;
  /** While old output is drawn again: the answers xterm.js gives to the questions in it (the
   *  cursor position, what kind of terminal) were given long ago, and must not reach the shell. */
  replaying: boolean;
}

const views = new Map<number, View>();
let xterm: Promise<{ Terminal: typeof Terminal; FitAddon: typeof FitAddon }> | null = null;

function load() {
  xterm ??= Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css")]).then(([x, f]) => ({
    Terminal: x.Terminal,
    FitAddon: f.FitAddon,
  }));
  return xterm;
}

// Output for a tab goes straight to its terminal, in order, never twice.
onTermData((id, seq, data) => {
  const v = views.get(id);
  if (!v) return;
  if (v.early) { v.early.push({ seq, data }); return; }
  if (seq <= v.seq) return;
  v.seq = seq;
  v.term.write(data);
});

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The terminal's colours from the theme's tokens, so it follows Dark, Light, Winter and your own
 * themes. Every accent is AA on --bg already; xterm keeps any colour at AA as well.
 */
export function termTheme(token: (name: string) => string): ITheme {
  const t = (name: string) => token(name).trim();
  const bg = t("--bg");
  const light = isLightColor(bg);
  return {
    background: bg,
    foreground: t("--text"),
    cursor: t("--blue"),
    cursorAccent: bg,
    selectionBackground: t("--blue-dim"),
    selectionForeground: t("--text-bright"),
    selectionInactiveBackground: t("--border"),
    // On a light ground "black" is the darkest ink and "white" a mid grey, so both stay readable.
    black: light ? t("--text-bright") : t("--panel"),
    brightBlack: light ? t("--text-muted") : t("--text-faint"),
    white: light ? t("--text-dim") : t("--text"),
    brightWhite: light ? t("--text-muted") : t("--text-bright"),
    red: t("--red"),
    brightRed: t("--rose"),
    green: t("--green"),
    brightGreen: t("--green"),
    yellow: t("--brass"),
    brightYellow: t("--brass"),
    blue: t("--blue"),
    brightBlue: t("--blue-soft"),
    magenta: t("--code"),
    brightMagenta: t("--rose"),
    cyan: t("--blue-soft"),
    brightCyan: t("--blue-soft"),
    scrollbarSliderBackground: wash(t("--fg-rgb"), 0.14),
    scrollbarSliderHoverBackground: wash(t("--fg-rgb"), 0.24),
    scrollbarSliderActiveBackground: wash(t("--fg-rgb"), 0.32),
  };
}

/** The foreground's channels (`236 237 239`) at a share, as xterm.js reads colours. */
const wash = (channels: string, alpha: number) => `rgba(${channels.split(/\s+/).join(", ")}, ${alpha})`;

/** A colour as `#rgb`/`#rrggbb` is light when its luminance is past the middle. */
export function isLightColor(hex: string): boolean {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);

let watching = false;
/** Theme changes (data-theme, your theme's colours on the root) recolour every terminal. */
function watchTheme(): void {
  if (watching || typeof MutationObserver === "undefined") return;
  watching = true;
  new MutationObserver(() => {
    const theme = termTheme(css);
    for (const v of views.values()) v.term.options.theme = theme;
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
}

/**
 * Keys the terminal leaves to the window or the clipboard: Ctrl+J and Ctrl+` hide the panel; copy
 * takes Ctrl+Shift+C (Cmd+C on a Mac) or Ctrl+C with text selected; paste is the browser's own
 * (Ctrl+V, Ctrl+Shift+V, Cmd+V), which xterm.js takes as a paste.
 */
export function termKey(e: KeyboardEvent, hasSelection: boolean, mac = isMac): "app" | "copy" | "paste" | "term" {
  if (e.type !== "keydown") return "term";
  const mod = mac ? e.metaKey : e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && !e.altKey && !e.shiftKey && (k === "j" || e.code === "Backquote")) return "app";
  if (mac) {
    if (e.metaKey && k === "c") return "copy";
    if (e.metaKey && k === "v") return "paste";
    return "term";
  }
  if (e.ctrlKey && e.shiftKey && !e.altKey && k === "c") return "copy";
  if (e.ctrlKey && !e.shiftKey && !e.altKey && k === "c" && hasSelection) return "copy";
  if (e.ctrlKey && !e.altKey && k === "v") return "paste";
  return "term";
}

/** The terminal for tab `id`, made the first time it shows; its output so far is drawn first. */
export async function viewFor(id: number): Promise<View> {
  const have = views.get(id);
  if (have) return have;
  const { Terminal, FitAddon } = await load();
  const again = views.get(id);
  if (again) return again;
  const host = document.createElement("div");
  host.className = "term-host";
  const term = new Terminal({
    fontFamily: css("--font-code").trim() || "monospace",
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: false,
    cursorStyle: "block",
    cursorInactiveStyle: "outline",
    scrollback: 5000,
    minimumContrastRatio: 4.5,
    drawBoldTextInBrightColors: false,
    theme: termTheme(css),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const view: View = { term, fit, host, seq: 0, early: [], replaying: false };
  views.set(id, view);
  watchTheme();
  term.attachCustomKeyEventHandler((e) => {
    const what = termKey(e, term.hasSelection());
    if (what === "copy") {
      if (e.type === "keydown") {
        const text = term.getSelection();
        if (text) void navigator.clipboard?.writeText(text).catch(() => {});
        if (!isMac) term.clearSelection();
      }
      return false;
    }
    // The window's shortcut and the browser's paste run as if the terminal were not there.
    return what === "term";
  });
  term.onData((d) => { if (!view.replaying) void termWrite(id, d); });
  term.onResize(({ cols, rows }) => void termResize(id, cols, rows));
  term.onSelectionChange(() => { if (activeTerm.value === id) termSelection.value = term.hasSelection(); });
  term.open(host);
  // Everything so far, then what came meanwhile and is newer.
  try {
    const back = await termAttach(id);
    if (back.text) {
      view.replaying = true;
      term.write(back.text, () => { view.replaying = false; });
    }
    view.seq = back.seq;
  } catch { /* closed meanwhile: it shows nothing */ }
  const early = view.early ?? [];
  view.early = null;
  for (const e of early) {
    if (e.seq <= view.seq) continue;
    view.seq = e.seq;
    term.write(e.data);
  }
  return view;
}

/** Shows tab `id` in `parent` (moving it there if it showed elsewhere) at the size of `parent`. */
export async function mountView(id: number, parent: HTMLElement, focus = false): Promise<void> {
  const v = await viewFor(id);
  if (!parent.isConnected) return;
  if (v.host.parentElement !== parent) parent.replaceChildren(v.host);
  fitView(id);
  termSelection.value = v.term.hasSelection();
  if (focus) v.term.focus();
}

/** Fits tab `id` to its place; nothing while it is hidden. */
export function fitView(id: number): void {
  const v = views.get(id);
  if (!v || !v.host.isConnected || !v.host.clientHeight) return;
  try { v.fit.fit(); } catch { /* not laid out yet */ }
}

/** The shell of tab `id` ended: its cursor goes, nothing waits for typing there any more. */
export function endView(id: number): void {
  views.get(id)?.term.write("[?25l");
}

export function focusView(id: number): void {
  views.get(id)?.term.focus();
}

/** The selected text of tab `id`, cut to SELECTION_MAX. */
export function selectionOf(id: number): { text: string; cut: boolean } {
  const text = views.get(id)?.term.getSelection() ?? "";
  return text.length > SELECTION_MAX ? { text: text.slice(0, SELECTION_MAX), cut: true } : { text, cut: false };
}

export function disposeView(id: number): void {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  v.term.dispose();
  v.host.remove();
}

/** Tab ids that have a view now (tests). */
export const viewIds = (): number[] => [...views.keys()];
