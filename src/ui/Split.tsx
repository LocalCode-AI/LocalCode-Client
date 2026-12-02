import { signal } from "@preact/signals";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { activeId, agentStatus, ensureLoaded } from "../state/app";
import {
  closeColumn, columns, focusColumn, grid, heights, maximizedShown, MIN_COLUMN_PX, MIN_ROW_PX, moveEdge, moveTile, normalWidths,
  setHeights, setWidths, takeArriving, toggleMaximize, widths,
} from "../state/split";
import { motionEase, motionMs, motionOff, motionPx } from "./motion";

/**
 * What a tile of the grid tells its chat: whether it is the first (mark, banners), whether its
 * header is part of the window's top row (it drags the window there), whether it fills the view
 * on its own, and how to close, maximize or restore it.
 */
export interface ColumnInfo { first: boolean; top: boolean; maximized: boolean; close: () => void; toggleMaximize: () => void }

/** A selector for the tile of chat `id` (ids are the agent's, quoted anyway). */
const chatAttr = (id: string) => `[data-chat="${id.replace(/["\\]/g, "\\$&")}"]`;

// The line under the focused tile's header stays this far from the tile's edges.
const LINE_INSET = 16;
// The line is drawn at this width and scaled to the tile's (only transform moves).
const LINE_BASE = 100;
// Arrow keys on an edge move it by this share of the width or height; with Shift, by the larger one.
const KEY_STEP = 0.02;
const KEY_STEP_BIG = 0.1;
// A tile narrower than this shows its title without the folder beside it.
const NARROW_PX = 460;
// The pointer has to travel this far before a press on a tile's title becomes a move.
const DRAG_PX = 6;
// The moved tile's label sits this far right of and below the pointer.
const LABEL_DX = 14;
const LABEL_DY = 10;
// A tile growing or settling from another place starts at no less, and no more, than this scale.
const FLIP_MIN = 0.25;
const FLIP_MAX = 4;

/** Where a tile sits in the grid, as shares of the grid's width and height. */
export interface TileRect { x: number; y: number; w: number; h: number }
/** An edge between two tiles of a row (`row`, after tile `index` of it), as shares of the grid. */
export interface RowEdge { row: number; index: number; x: number; y: number; h: number }

/**
 * Where each tile of `rows` goes: a row's tiles share its width by their weights, the rows share
 * the height by `rowShares` (even when they do not fit). Also the edges between tiles of a row.
 */
export function tileLayout(rows: readonly string[][], weightOf: (id: string) => number, rowShares: readonly number[]): { rects: Map<string, TileRect>; edges: RowEdge[] } {
  const hs = normalWidths(rowShares, rows.length);
  const rects = new Map<string, TileRect>();
  const edges: RowEdge[] = [];
  let y = 0;
  rows.forEach((ids, r) => {
    const ws = normalWidths(ids.map(weightOf), ids.length);
    let x = 0;
    ids.forEach((id, i) => {
      rects.set(id, { x, y, w: ws[i], h: hs[r] });
      x += ws[i];
      if (i < ids.length - 1) edges.push({ row: r, index: i, x, y, h: hs[r] });
    });
    y += hs[r];
  });
  return { rects, edges };
}

const pct = (n: number) => `${n * 100}%`;

// Tiles keep their place in the page as they move around the grid: moving an element in the page
// would throw away its scroll position. Each chat gets a number when it first shows.
let seq = 0;
const order = new Map<string, number>();
const orderOf = (id: string) => {
  let n = order.get(id);
  if (n === undefined) { n = seq++; order.set(id, n); }
  return n;
};

/** The tile being moved by its title, while it is. */
interface TileDrag { id: string; title: string; x: number; y: number; target: { at: number; box: DOMRect } | null }
export const tileDrag = signal<TileDrag | null>(null);

/**
 * Two to six chats in a grid: up to three side by side, in one or two rows. Each tile is a whole
 * chat (header, transcript, composer); the one with the focus is the open chat, marked by a blue
 * line under its header that glides to the tile that takes the focus. The edges between tiles and
 * between the rows move with the pointer or the arrow keys; a tile moves by its title, and fills
 * the view on its own with a double click on its header.
 */
export function SplitView({ ids, column }: { ids: string[]; column: (id: string, info: ColumnInfo) => JSX.Element | null }): JSX.Element {
  const all = columns.value;
  const allShares = normalWidths(widths.value, all.length);
  const rows = grid.value;
  const maxed = maximizedShown.value;
  const { rects, edges } = tileLayout(rows, (id) => allShares[all.indexOf(id)] ?? 0, heights.value);
  const box = useRef<HTMLDivElement>(null);
  // Which way an edge is being dragged, for the cursor over the whole grid.
  const [resizing, setResizing] = useState<"x" | "y" | null>(null);
  const focused = activeId.value;
  // The view's size, for which tiles are narrow.
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A change of which tiles show, their order or the maximized one glides each tile from where it
  // was seen to its new place (a resize does not: it follows the pointer or the window).
  const flipKey = `${rows.map((r) => r.join(" ")).join(" / ")}|${maxed ?? ""}`;
  const lastKey = useRef<string | null>(null);
  const before = useRef<Map<string, DOMRect> | null>(null);
  if (box.current && lastKey.current !== null && lastKey.current !== flipKey && !before.current) before.current = tileBoxes(box.current);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    lastKey.current = flipKey;
    if (was && box.current) glide(box.current, was);
  }, [flipKey]);

  /** New shares for the tiles of one row, written back into all tiles (some may be hidden). */
  const storeRow = (rowIds: readonly string[], next: number[]) => {
    const ids0 = columns.peek();
    const cur = normalWidths(widths.peek(), ids0.length);
    const total = rowIds.reduce((sum, id) => sum + (cur[ids0.indexOf(id)] ?? 0), 0) || 1;
    setWidths(cur.map((w, k) => {
      const at = rowIds.indexOf(ids0[k]);
      return at < 0 ? w : next[at] * total;
    }));
  };
  const rowShares = normalWidths(heights.value, rows.length);
  // Tiles in the page's order, which never changes while they show (see `order`).
  for (const id of all) orderOf(id);
  const inPage = [...ids].sort((a, b) => orderOf(a) - orderOf(b));
  const firstId = maxed ?? rows[0]?.[0];

  return (
    <div ref={box} class={`split${resizing ? " is-resizing" : ""}${resizing === "y" ? " is-rows" : ""}${maxed ? " is-maximized" : ""}${rows.length > 1 ? " is-grid" : ""}`}>
      {inPage.map((id) => {
        const r = rows.findIndex((row) => row.includes(id));
        const row = rows[r] ?? [];
        const rect = maxed === id ? { x: 0, y: 0, w: 1, h: 1 } : rects.get(id) ?? { x: 0, y: 0, w: 1, h: 1 };
        const away = !!maxed && maxed !== id;
        const info: ColumnInfo = {
          first: id === firstId, top: maxed === id || r === 0, maximized: maxed === id,
          close: () => leaveColumn(box.current, id), toggleMaximize: () => void toggleMaximize(id),
        };
        return (
          <Tile
            key={id} id={id} rect={rect} focused={id === focused} away={away} index={ids.indexOf(id)}
            narrow={width > 0 && width * rect.w < NARROW_PX} top={info.top} first={info.first}
            topEnd={maxed === id || (r === 0 && row[row.length - 1] === id)} movable={!maxed && ids.length > 1}
          >
            {column(id, info)}
          </Tile>
        );
      })}
      {maxed ? null : edges.map((e) => (
        <ColumnEdge
          key={`${e.row}:${e.index}`} edge={e} shares={normalWidths(rows[e.row].map((id) => allShares[all.indexOf(id)] ?? 0), rows[e.row].length)}
          box={box} store={(next) => storeRow(rows[e.row], next)} onDrag={(on) => setResizing(on ? "x" : null)}
        />
      ))}
      {!maxed && rows.length > 1 ? <RowEdgeLine y={rowShares[0]} shares={rowShares} box={box} onDrag={(on) => setResizing(on ? "y" : null)} /> : null}
      {/* Its shape tells the line to measure again: a change of tiles or shares moves it (signals skip a render with equal props). */}
      <FocusLine box={box} focused={focused} shape={`${flipKey}|${widths.value.join(" ")}|${heights.value.join(" ")}`} />
      <TileDragLayer />
    </div>
  );
}

/** Where each tile of the grid is seen right now (a glide may be running), by chat. */
function tileBoxes(split: HTMLElement): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>();
  for (const el of split.querySelectorAll<HTMLElement>(":scope > .split-col")) {
    if (el.dataset.chat) out.set(el.dataset.chat, el.getBoundingClientRect());
  }
  return out;
}

/**
 * Each tile that changed place glides there from where it was seen: moved, scaled evenly to its
 * old size around its old centre, settling on the spring. Only transform moves; a glide still
 * running is taken over from where it is. New tiles have their own entrance, gone ones their exit.
 */
function glide(split: HTMLElement, was: Map<string, DOMRect>): void {
  const tiles = [...split.querySelectorAll<HTMLElement>(":scope > .split-col")];
  for (const el of tiles) for (const a of el.getAnimations?.() ?? []) if (a.id === "tile-glide") a.cancel();
  if (motionOff()) return;
  const timing = { duration: motionMs("--dur-4"), easing: motionEase("--spring"), id: "tile-glide" };
  for (const el of tiles) {
    const from = el.dataset.chat ? was.get(el.dataset.chat) : undefined;
    if (!from || typeof el.animate !== "function") continue;
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height) continue;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const s = Math.min(FLIP_MAX, Math.max(FLIP_MIN, Math.min(from.width / to.width, from.height / to.height)));
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01) continue;
    const anim = el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transform: "none" }], timing);
    // The edges step back while tiles glide over them, and come back once all have landed.
    split.classList.add("is-gliding");
    gliding++;
    const landed = () => { if (--gliding <= 0) { gliding = 0; split.classList.remove("is-gliding"); } };
    anim.addEventListener("finish", landed);
    anim.addEventListener("cancel", landed);
  }
}

// Glides still running in the grid.
let gliding = 0;

/**
 * A tile's way out: it fades a short way toward its edge, shorter than it came in, and is then
 * closed; the tiles beside it take its room. At once with motion off.
 */
function leaveColumn(split: HTMLElement | null, id: string): void {
  const el = split?.querySelector<HTMLElement>(`:scope > .split-col${chatAttr(id)}`);
  if (!el || motionOff() || typeof el.animate !== "function") { closeColumn(id); return; }
  el.inert = true;
  const away = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${motionPx("--rise-3")}px)` }], {
    duration: motionMs("--dur-out-3"), easing: motionEase("--ease-in"), fill: "forwards",
  });
  const done = () => closeColumn(id);
  away.addEventListener("finish", done);
  away.addEventListener("cancel", done);
}

// Parts of a tile's header that keep their own presses and double clicks.
const OWN_PRESS = "button, a, input, textarea, select, h1, [role=menu], [role=listbox], .picker";

/**
 * One tile. A press or the keyboard's focus anywhere in it gives it the focus first, so a click
 * on its Send, Stop or a permission button acts on this chat. A double click on its header fills
 * the view with it, or gives the room back; it does not maximize the window there. A press on its
 * title that travels moves the tile. A chat beside the open one loads on its own.
 */
function Tile({ id, rect, focused, away, index, narrow, top, first, topEnd, movable, children }: {
  id: string; rect: TileRect; focused: boolean; away: boolean; index: number; narrow: boolean; top: boolean; first: boolean; topEnd: boolean;
  movable: boolean; children: ComponentChildren;
}): JSX.Element {
  const running = agentStatus.value.running;
  useEffect(() => { void ensureLoaded(id); }, [id, running]);
  // The chat just opened to the side comes in from that side, once.
  const [arriving, setArriving] = useState(() => takeArriving(id));
  const inHead = (e: Event) => {
    const t = e.target as Element | null;
    return !!t?.closest?.(".chat-head") && !t.closest(OWN_PRESS);
  };
  return (
    <div
      class={`split-col${focused ? " is-focused" : ""}${narrow ? " is-narrow" : ""}${arriving ? " split-col-in" : ""}${away ? " is-away" : ""}${top ? " is-top" : ""}${first ? " is-first" : ""}${topEnd ? " is-top-end" : ""}`}
      data-chat={id} inert={away || undefined} aria-hidden={away || undefined}
      style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h), "--i": index }}
      onPointerDownCapture={() => focusColumn(id)} onFocusIn={() => focusColumn(id)}
      onPointerDown={(e) => {
        const t = e.target as Element | null;
        if (movable && t?.closest?.(".chat-head h1")) pressTile(e, id, t.closest("h1")?.textContent ?? "");
      }}
      // The second press of a double click: the window's top row would maximize the window (the
      // drag region hears it on the page), here it is the tile's. macOS acts on the release.
      onMouseDown={(e) => {
        if (e.button !== 0 || e.detail !== 2 || !inHead(e)) return;
        e.preventDefault();
        e.stopPropagation();
        toggleMaximize(id);
      }}
      onMouseUp={(e) => { if (e.button === 0 && e.detail === 2 && inHead(e)) e.stopPropagation(); }}
      // The composer comes in last: once it is in, the tile is.
      onAnimationEnd={(e) => { if (arriving && e.animationName === "side-in" && (e.target as Element).classList.contains("composer-wrap")) setArriving(false); }}
    >
      {children}
    </div>
  );
}

/**
 * A press on a tile's title that may become a move: past a few pixels the title follows the
 * pointer, the tile under it lights up, and letting go puts the tile in its place (the tiles
 * between shift by one). Escape cancels. Only the main button of a mouse or pen.
 */
function pressTile(e: PointerEvent, id: string, title: string): void {
  if (e.button !== 0 || e.pointerType === "touch" || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const split = (e.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".split");
  if (!split) return;
  const x0 = e.clientX, y0 = e.clientY;
  let started = false;
  const targetAt = (x: number, y: number) => {
    for (const el of split.querySelectorAll<HTMLElement>(":scope > .split-col:not(.is-away)")) {
      const b = el.getBoundingClientRect();
      if (x < b.left || x >= b.right || y < b.top || y >= b.bottom) continue;
      const at = columns.peek().indexOf(el.dataset.chat ?? "");
      return at < 0 || el.dataset.chat === id ? null : { at, box: b };
    }
    return null;
  };
  const move = (m: PointerEvent) => {
    if (!started) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < DRAG_PX) return;
      started = true;
      document.body.classList.add("is-dragging-chat");
    }
    tileDrag.value = { id, title, x: m.clientX, y: m.clientY, target: targetAt(m.clientX, m.clientY) };
  };
  const stop = () => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", stop, true);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("is-dragging-chat");
    tileDrag.value = null;
  };
  const up = (u: PointerEvent) => {
    const target = started ? targetAt(u.clientX, u.clientY) : null;
    stop();
    if (target) moveTile(id, target.at);
  };
  const key = (k: KeyboardEvent) => {
    if (k.key !== "Escape" || !started) return;
    k.preventDefault();
    k.stopPropagation();
    stop();
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", stop, true);
  window.addEventListener("keydown", key, true);
}

/** The moved tile's title at the pointer, and the tile whose place it would take. */
function TileDragLayer(): JSX.Element | null {
  const d = tileDrag.value;
  if (!d) return null;
  const b = d.target?.box;
  return (
    <>
      {b ? (
        <div
          key={d.target!.at} class="split-drop" aria-hidden="true"
          style={{ left: `${b.left + 8}px`, top: `${b.top + 52}px`, width: `${Math.max(0, b.width - 16)}px`, height: `${Math.max(0, b.height - 60)}px` }}
        >
          <span class="split-drop-label">Move here</span>
        </div>
      ) : null}
      <div class="chat-drag" aria-hidden="true" style={{ left: `${d.x + LABEL_DX}px`, top: `${d.y + LABEL_DY}px` }}>{d.title}</div>
    </>
  );
}

/**
 * A press on an edge that drags it: `delta` turns the pointer's travel into the new shares.
 * Returns the pointerdown handler.
 */
function useEdgeDrag(box: { current: HTMLDivElement | null }, axis: "x" | "y", onMove: (delta: number) => void, onDrag: (on: boolean) => void) {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const size = (axis === "x" ? box.current?.clientWidth : box.current?.clientHeight) ?? 0;
    if (!size) return;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const start = axis === "x" ? e.clientX : e.clientY;
    setDragging(true);
    onDrag(true);
    const drag = (m: PointerEvent) => onMove(((axis === "x" ? m.clientX : m.clientY) - start) / size);
    const end = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      setDragging(false);
      onDrag(false);
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  return { dragging, onPointerDown };
}

/**
 * The edge between two tiles of a row: a hairline (in the top row below the window's top row),
 * wider to the pointer. Dragging moves it, the arrow keys move it in steps (Shift: bigger ones), a
 * double click shares the room evenly.
 */
function ColumnEdge({ edge, shares, box, store, onDrag }: {
  edge: RowEdge; shares: number[]; box: { current: HTMLDivElement | null }; store: (next: number[]) => void; onDrag: (on: boolean) => void;
}): JSX.Element {
  // Shares of the row; the pointer's travel is a share of the whole width, so of the row too.
  const min = () => MIN_COLUMN_PX / Math.max(1, box.current?.clientWidth ?? 1);
  const from = useRef(shares);
  const move = (delta: number) => store(moveEdge(shares, edge.index, delta, min()));
  const { dragging, onPointerDown } = useEdgeDrag(box, "x", (d) => store(moveEdge(from.current, edge.index, d, min())), onDrag);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP;
    if (e.key === "ArrowLeft") move(-step);
    else if (e.key === "ArrowRight") move(step);
    else return;
    e.preventDefault();
  };
  const even = () => {
    const pair = shares[edge.index] + shares[edge.index + 1];
    store(moveEdge(shares, edge.index, pair / 2 - shares[edge.index], min()));
  };
  return (
    <div
      class={`split-edge${edge.row === 0 ? " is-top" : ""}${dragging ? " is-dragging" : ""}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Resize columns" title="Drag to resize, double click to even out"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((shares[edge.index] / (shares[edge.index] + shares[edge.index + 1])) * 100)}
      style={{ left: pct(edge.x), top: pct(edge.y), height: pct(edge.h) }}
      onPointerDown={(e) => { from.current = shares; onPointerDown(e); }} onKeyDown={onKeyDown} onDblClick={even}
    />
  );
}

/** The edge between the two rows: a hairline across the grid, taller to the pointer; the up and down keys move it. */
function RowEdgeLine({ y, shares, box, onDrag }: { y: number; shares: number[]; box: { current: HTMLDivElement | null }; onDrag: (on: boolean) => void }): JSX.Element {
  const min = () => MIN_ROW_PX / Math.max(1, box.current?.clientHeight ?? 1);
  const from = useRef(shares);
  const move = (delta: number) => setHeights(moveEdge(shares, 0, delta, min()));
  const { dragging, onPointerDown } = useEdgeDrag(box, "y", (d) => setHeights(moveEdge(from.current, 0, d, min())), onDrag);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP;
    if (e.key === "ArrowUp") move(-step);
    else if (e.key === "ArrowDown") move(step);
    else return;
    e.preventDefault();
  };
  return (
    <div
      class={`split-row-edge${dragging ? " is-dragging" : ""}`} role="separator" aria-orientation="horizontal" tabIndex={0}
      aria-label="Resize rows" title="Drag to resize, double click to even out"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shares[0] * 100)}
      style={{ top: pct(y) }}
      onPointerDown={(e) => { from.current = shares; onPointerDown(e); }} onKeyDown={onKeyDown} onDblClick={() => setHeights([0.5, 0.5])}
    />
  );
}

/**
 * The blue line under the focused tile's header. It glides to the tile that takes the focus (the
 * sidebar's indicator does the same between rows) and follows an edge that moves at once.
 */
function FocusLine({ box, focused }: { box: { current: HTMLDivElement | null }; focused: string | null; shape: string }): JSX.Element {
  const [place, setPlace] = useState<{ x: number; y: number; w: number } | null>(null);
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    const col = focused ? box.current?.querySelector<HTMLElement>(`:scope > .split-col${chatAttr(focused)}:not(.is-away)`) : null;
    if (!col) { if (place) setPlace(null); return; }
    const next = { x: col.offsetLeft + LINE_INSET, y: col.offsetTop, w: Math.max(0, col.offsetWidth - 2 * LINE_INSET) };
    if (!place || place.x !== next.x || place.y !== next.y || place.w !== next.w) setPlace(next);
  });
  // Placed once without gliding; from then on it glides.
  useEffect(() => {
    if (!place || settled) return;
    const raf = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(raf);
  }, [place, settled]);
  // A window resize moves the tiles without a render.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setPlace((p) => (p ? { ...p } : p)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span
      class={`split-focus${place ? "" : " is-hidden"}${settled ? " is-settled" : ""}`} aria-hidden="true"
      style={place ? { transform: `translate(${place.x}px, ${place.y}px) scaleX(${place.w / LINE_BASE})` } : undefined}
    />
  );
}
