import { computed, effect, signal } from "@preact/signals";
import { activeId, booted, chats, openChat } from "./app";
import { sidebarWidth } from "./sidebarWidth";
import { previewTaken } from "./preview";
import { sidebarOpen, takeFiles } from "./ui";

/**
 * Chats side by side: a grid of up to three tiles in a row and two rows, each tile a whole chat
 * with its own header, transcript and composer. The tile with the focus is the open chat
 * (`activeId`), so sending, stopping, answering and the window's keys work on it as on a single
 * chat. A tile can fill the view on its own for a while (maximized) and come back. Nothing here
 * reaches the agent.
 */

/** At most this many tiles in a row. */
export const MAX_COLUMNS = 3;
/** At most this many rows. */
export const MAX_ROWS = 2;
/** At most this many chats in the grid. */
export const MAX_TILES = MAX_COLUMNS * MAX_ROWS;
/** Below this window width the view falls back to one chat; the tiles are kept for when it widens. */
export const SPLIT_MIN_WINDOW = 1100;
/** No tile gets narrower than this, by resizing or by a narrow window. */
export const MIN_COLUMN_PX = 340;
/** No tile gets lower than this; a window lower than two of them has one row. */
export const MIN_ROW_PX = 340;

/** The chats in the grid, in reading order (left to right, then the next row); empty when one chat shows as usual. */
export const columns = signal<string[]>([]);
/** Each tile's share of its row's width, in the order of `columns` (a row's shares are taken relative to each other). */
export const widths = signal<number[]>([]);
/** Each row's share of the height, top first; empty or not two long means even rows. */
export const heights = signal<number[]>([]);
/** The tile that fills the view on its own, until it is restored. */
export const maximized = signal<string | null>(null);
/** The window's width, which decides how many tiles fit in a row. */
export const windowWidth = signal(typeof window === "undefined" ? 0 : window.innerWidth);
/** The window's height, which decides whether a second row fits. */
export const windowHeight = signal(typeof window === "undefined" ? 0 : window.innerHeight);

/** How many tiles fit next to each other in a window this wide; 1 means one chat. */
export function columnsThatFit(win: number, sidebar: boolean): number {
  if (win < SPLIT_MIN_WINDOW) return 1;
  // The preview at the right edge takes its width from the tiles (state/preview.ts).
  return Math.max(1, Math.min(MAX_COLUMNS, Math.floor((win - (sidebar ? sidebarWidth.value : 0) - previewTaken.value) / MIN_COLUMN_PX)));
}

/** How many rows fit in a window this high. */
export function rowsThatFit(height: number): number {
  return height >= MAX_ROWS * MIN_ROW_PX ? MAX_ROWS : 1;
}

/**
 * The tiles on screen: all of them when they fit, else as many as fit around the focused one.
 * Empty when fewer than two would show (the usual single view then shows the focused chat).
 */
export function shownColumns(ids: readonly string[], focused: string | null, fit: number): string[] {
  if (ids.length < 2 || fit < 2) return [];
  if (ids.length <= fit) return [...ids];
  const at = Math.max(0, focused ? ids.indexOf(focused) : 0);
  const start = Math.min(at, ids.length - fit);
  return ids.slice(start, start + fit);
}

/**
 * How `n` tiles fill the rows when at most `perRow` go in one: one row while they fit, else two,
 * the upper one taking the odd tile (3 is two over one, 5 is three over two).
 */
export function gridRows(n: number, perRow: number): number[] {
  if (n < 1) return [];
  if (n <= perRow || perRow < 1) return [n];
  const top = Math.ceil(n / 2);
  return [top, n - top];
}

/** The tiles the window holds: none below two, so the usual single view shows. */
export const capacity = computed(() => {
  const perRow = columnsThatFit(windowWidth.value, sidebarOpen.value);
  return perRow < 2 ? 1 : perRow * rowsThatFit(windowHeight.value);
});

/** The tiles on screen now (see shownColumns). */
export const shown = computed(() => shownColumns(columns.value, activeId.value, capacity.value));

/** The tiles on screen, row by row. */
export const grid = computed<string[][]>(() => {
  const ids = shown.value;
  const out: string[][] = [];
  let at = 0;
  for (const n of gridRows(ids.length, columnsThatFit(windowWidth.value, sidebarOpen.value))) {
    out.push(ids.slice(at, at + n));
    at += n;
  }
  return out;
});

/** The maximized tile while it is on screen; null shows the whole grid. */
export const maximizedShown = computed(() => {
  const m = maximized.value;
  return m && shown.value.includes(m) ? m : null;
});

/** Whether the window has room for a chat beside the open one. */
export const roomBeside = computed(() => columnsThatFit(windowWidth.value, sidebarOpen.value) >= 2);

/** Shares that add up to 1, equal when `w` does not fit `n` tiles. */
export function normalWidths(w: readonly number[], n: number): number[] {
  if (w.length !== n || w.some((x) => !(x > 0))) return Array.from({ length: n }, () => 1 / n);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}

/**
 * Moves the edge between tile (or row) `i` and the next by `delta` (a share of the whole); neither
 * gets smaller than `min`. Returns the new shares.
 */
export function moveEdge(w: readonly number[], i: number, delta: number, min: number): number[] {
  if (i < 0 || i >= w.length - 1) return [...w];
  const pair = w[i] + w[i + 1];
  const floor = Math.min(min, pair / 2);
  const left = Math.min(pair - floor, Math.max(floor, w[i] + delta));
  const out = [...w];
  out[i] = left;
  out[i + 1] = pair - left;
  return out;
}

// True while a grid change of our own moves the open chat: no chat switch plays for it (chatSwitch.ts).
let quiet = false;

/** Whether the open chat is changing because the focus moved between tiles, one opened or one closed. */
export function splitSwitching(): boolean {
  return quiet;
}

function quietly(f: () => void): void {
  quiet = true;
  try { f(); } finally { quiet = false; }
}

// The chat opened to the side last, which comes in from the side once (Split.tsx takes it).
let arriving: string | null = null;

/** The chat that was just opened to the side, once; null after that. */
export function takeArriving(id: string): boolean {
  if (arriving !== id) return false;
  arriving = null;
  return true;
}

function setColumns(next: string[], w: number[]): void {
  if (next.length < 2) {
    columns.value = [];
    widths.value = [];
    heights.value = [];
    maximized.value = null;
    return;
  }
  widths.value = normalWidths(w, next.length);
  columns.value = next;
  if (maximized.peek() && !next.includes(maximized.peek()!)) maximized.value = null;
}

/** Whether `id` can open beside the chat on screen now. */
export function canOpenBeside(id: string): boolean {
  if (!roomBeside.value) return false;
  const cur = columns.value;
  if (cur.length >= 2) return !shown.value.includes(id) || maximizedShown.value !== null;
  return !!activeId.value && activeId.value !== id;
}

/**
 * Opens chat `id` in a tile of its own beside the open one and gives it the focus. `place.at` is
 * where it goes (an index into the tiles); with `replace`, or with no room for another tile, it
 * takes that tile's place instead (by default the one after the focused tile). A maximized tile
 * gives the room back to the grid.
 */
export function openBeside(id: string, place?: { at: number; replace?: boolean }): void {
  if (!chats.peek().some((c) => c.id === id)) return;
  const cur = columns.peek();
  const focused = activeId.peek();
  const base = cur.length >= 2 ? cur : focused && focused !== id && chats.peek().some((c) => c.id === focused) ? [focused] : [];
  // Nothing open to put it beside: it simply opens.
  if (!base.length) { void openChat(id); return; }
  maximized.value = null;
  if (base.includes(id)) { focusColumn(id); return; }
  const keep = normalWidths(cur.length >= 2 ? widths.peek() : [], base.length);
  const f = Math.max(0, focused ? base.indexOf(focused) : 0);
  const full = Math.min(MAX_TILES, Math.max(2, capacity.peek()));
  if (place?.replace || base.length >= full) {
    const at = place ? Math.min(base.length - 1, Math.max(0, place.at)) : f + 1 < base.length ? f + 1 : Math.max(0, f - 1);
    setColumns(base.map((x, i) => (i === at ? id : x)), keep);
  } else {
    const at = place ? Math.min(base.length, Math.max(0, place.at)) : f + 1;
    setColumns([...base.slice(0, at), id, ...base.slice(at)], []);
  }
  arriving = id;
  takeFiles(id);
  quietly(() => void openChat(id));
}

/** Gives tile `id` the focus: it becomes the open chat. */
export function focusColumn(id: string): void {
  if (activeId.peek() === id || !columns.peek().includes(id)) return;
  // At once, so a click that gave the focus (a file chip's remove) already works on this chat's files.
  takeFiles(id);
  quietly(() => void openChat(id));
}

/** Closes tile `id`; the focus goes to the tile before it when it had it. One left is the usual single view. */
export function closeColumn(id: string): void {
  const cur = columns.peek();
  const i = cur.indexOf(id);
  if (i < 0) return;
  const next = cur.filter((x) => x !== id);
  const w = widths.peek().filter((_, k) => k !== i);
  const heir = activeId.peek() === id ? next[Math.max(0, i - 1)] : null;
  setColumns(next, w);
  if (heir) quietly(() => void openChat(heir));
}

/** Sets the shares of the tiles (after a resize). */
export function setWidths(w: number[]): void {
  if (w.length === columns.peek().length) widths.value = normalWidths(w, w.length);
}

/** Sets the shares of the two rows (after a resize). */
export function setHeights(h: number[]): void {
  if (h.length === MAX_ROWS) heights.value = normalWidths(h, h.length);
}

/**
 * Moves tile `id` to place `to` in the reading order; the tiles between shift by one. Its width
 * share goes with it. The focus stays where it is.
 */
export function moveTile(id: string, to: number): void {
  const cur = columns.peek();
  const from = cur.indexOf(id);
  if (from < 0) return;
  const at = Math.min(cur.length - 1, Math.max(0, to));
  if (at === from) return;
  const next = [...cur];
  next.splice(from, 1);
  next.splice(at, 0, id);
  const w = normalWidths(widths.peek(), cur.length);
  const [share] = w.splice(from, 1);
  w.splice(at, 0, share);
  widths.value = w;
  columns.value = next;
}

/**
 * Lets tile `id` (by default the focused one) fill the view on its own, or gives the room back to
 * the grid when it already does. It takes the focus. False when there is no grid on screen.
 */
export function toggleMaximize(id: string | null = activeId.peek()): boolean {
  if (!id) return false;
  if (maximized.peek() === id && columns.peek().includes(id)) { maximized.value = null; return true; }
  if (shown.peek().length < 2 || !shown.peek().includes(id)) return false;
  maximized.value = id;
  focusColumn(id);
  return true;
}

const GRID_KEY = "localcode.grid";

/** The grid as kept for a reload of the page. */
export interface SavedGrid { columns: string[]; widths: number[]; heights: number[]; maximized: string | null }

/**
 * A kept grid as it may come back: only chats the app knows, at most a full grid, shares that are
 * numbers above 0 (else even), a maximized tile only when it is one of them. Null for fewer than two.
 */
export function readGrid(raw: string | null, known: ReadonlySet<string>): SavedGrid | null {
  let v: unknown;
  try { v = JSON.parse(raw ?? "null"); } catch { return null; }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ids = Array.isArray(o.columns) ? o.columns : [];
  const w = Array.isArray(o.widths) ? o.widths : [];
  const keep = ids.map((id, i) => [id, w[i]] as const)
    .filter(([id], i) => typeof id === "string" && known.has(id) && ids.indexOf(id) === i).slice(0, MAX_TILES);
  if (keep.length < 2) return null;
  const columns = keep.map(([id]) => id as string);
  const share = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
  const h = Array.isArray(o.heights) ? o.heights.map(share) : [];
  return {
    columns,
    widths: normalWidths(keep.map(([, x]) => share(x)), columns.length),
    heights: h.length === MAX_ROWS && h.every((x) => x > 0) ? normalWidths(h, MAX_ROWS) : [],
    maximized: typeof o.maximized === "string" && columns.includes(o.maximized) ? o.maximized : null,
  };
}

/**
 * A reload of the page (not a new start of the app) brings the grid back as it was: its chats,
 * their order, the shares and a maximized tile. Kept in sessionStorage, which a reload keeps and a
 * new start does not. Written only once the last one has had its chance to come back.
 */
function keepGridOverReload(): () => void {
  let stopSave: (() => void) | null = null;
  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(GRID_KEY); } catch { /* nothing kept */ }
    const g = readGrid(raw, new Set(chats.peek().map((c) => c.id)));
    // The open chat came back already (app.ts); the grid comes back around it, never over another.
    const open = activeId.peek();
    if (g && columns.peek().length < 2 && (!open || g.columns.includes(open))) {
      widths.value = g.widths;
      heights.value = g.heights;
      columns.value = g.columns;
      maximized.value = g.maximized;
      if (!open) quietly(() => void openChat(g.maximized ?? g.columns[0]));
    }
    stopSave = effect(() => {
      const value = columns.value.length >= 2
        ? JSON.stringify({ columns: columns.value, widths: widths.value, heights: heights.value, maximized: maximized.value } satisfies SavedGrid)
        : null;
      try {
        if (value) sessionStorage.setItem(GRID_KEY, value);
        else sessionStorage.removeItem(GRID_KEY);
      } catch { /* a reload shows one chat */ }
    });
  };
  // After the first connection: the open chat has come back by then (same task), so a microtask later.
  const stopBoot = booted.subscribe((on) => { if (on) queueMicrotask(restore); });
  return () => { stopBoot(); stopSave?.(); };
}

/**
 * Keeps the grid in step with the rest of the app: a chat opened elsewhere (the sidebar, the
 * palette, a new chat) takes the focused tile's place, a deleted chat's tile goes, and the
 * window's size decides how many show. Returns the cleanup.
 */
export function installSplit(): () => void {
  let prev = activeId.peek();
  const stopActive = activeId.subscribe((id) => {
    const from = prev;
    prev = id;
    const cur = columns.peek();
    if (cur.length < 2 || quiet || id === from || (id && cur.includes(id))) return;
    if (!id) {
      // A deleted chat's tile is gone already (below); anything else with no chat open (an area
      // with none) leaves the grid for the single view.
      if (from && !chats.peek().some((c) => c.id === from)) return;
      setColumns([], []);
      return;
    }
    const at = from ? cur.indexOf(from) : -1;
    if (at < 0) { setColumns([], []); return; }
    // A maximized tile stays maximized with the chat that took its place.
    if (maximized.peek() === from) maximized.value = id;
    setColumns(cur.map((x, i) => (i === at ? id : x)), widths.peek());
  });
  const stopChats = chats.subscribe((list) => {
    const cur = columns.peek();
    if (!cur.length) return;
    const known = new Set(list.map((c) => c.id));
    if (cur.every((id) => known.has(id))) return;
    const focused = activeId.peek();
    const keep = cur.filter((id) => known.has(id));
    const w = widths.peek().filter((_, k) => known.has(cur[k]));
    setColumns(keep, w);
    // The focused chat was deleted: once it is closed, the tile beside it takes the focus.
    if (focused && !known.has(focused) && keep.length) {
      const i = cur.indexOf(focused);
      const heir = keep[Math.min(keep.length - 1, Math.max(0, i - 1))];
      queueMicrotask(() => { if (activeId.peek() === null || activeId.peek() === focused) quietly(() => void openChat(heir)); });
    }
  });
  let raf = 0;
  const resize = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      windowWidth.value = window.innerWidth;
      windowHeight.value = window.innerHeight;
    });
  };
  windowWidth.value = window.innerWidth;
  windowHeight.value = window.innerHeight;
  window.addEventListener("resize", resize);
  const stopKeep = keepGridOverReload();
  return () => {
    stopActive();
    stopChats();
    stopKeep();
    window.removeEventListener("resize", resize);
    cancelAnimationFrame(raf);
  };
}
