import { signal } from "@preact/signals";
import type { JSX } from "preact";
import { activeId, page } from "../state/app";
import { capacity, columns, MAX_TILES, maximizedShown, openBeside, roomBeside, shown } from "../state/split";

/** Where a chat dragged from the sidebar would open: its place among the columns, and the box that lights up. */
export interface DropTarget { at: number; replace: boolean; box: { left: number; top: number; width: number; height: number } }

interface Drag { id: string; title: string; x: number; y: number; target: DropTarget | null }

/** The chat being dragged from the sidebar, while it is. */
export const chatDrag = signal<Drag | null>(null);

// The pointer has to travel this far before a press on a row becomes a drag.
const DRAG_PX = 6;
// The drag's label sits this far right of and below the pointer.
const LABEL_DX = 14;
const LABEL_DY = 10;

type Box = DropTarget["box"];
const boxOf = (r: DOMRect | Box): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });
const half = (r: Box, right: boolean): Box => ({ ...r, left: right ? r.left + r.width / 2 : r.left, width: r.width / 2 });

/**
 * Where a drop at (x, y) opens chat `id`: over one chat, in the half under the pointer (beside it on
 * that side); over a tile of the grid when there is no room for another, in its place. Over a
 * maximized tile, beside it as over one chat. Null outside the chat view, or over a chat that is
 * already on screen.
 */
export function dropTargetAt(id: string, x: number, y: number): DropTarget | null {
  const main = document.querySelector<HTMLElement>(".main");
  if (!main || page.peek() !== "chat") return null;
  const r = main.getBoundingClientRect();
  if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
  const cols = [...main.querySelectorAll<HTMLElement>(":scope > .split > .split-col:not(.is-away)")];
  if (!cols.length || maximizedShown.peek()) {
    const open = activeId.peek();
    if (!open || open === id) return null;
    const at0 = columns.peek().indexOf(open);
    const right = x >= r.left + r.width / 2;
    if (at0 >= 0 && columns.peek().includes(id)) return null;
    const base = at0 < 0 ? 0 : at0;
    return { at: base + (right ? 1 : 0), replace: false, box: half(boxOf(r), right) };
  }
  if (shown.peek().includes(id)) return null;
  const all = columns.peek();
  const full = all.length >= Math.min(MAX_TILES, Math.max(2, capacity.peek()));
  for (const col of cols) {
    const c = col.getBoundingClientRect();
    if (x < c.left || x >= c.right || y < c.top || y >= c.bottom) continue;
    const at = all.indexOf(col.dataset.chat ?? "");
    if (at < 0) return null;
    if (full) return { at, replace: true, box: boxOf(c) };
    const right = x >= c.left + c.width / 2;
    return { at: right ? at + 1 : at, replace: false, box: half(boxOf(c), right) };
  }
  return null;
}

// A drag just ended on this row: the click that follows the release is not a click.
let dropped: string | null = null;

/** True once for the click that follows a drag of chat `id`. */
export function consumeDragClick(id: string): boolean {
  if (dropped !== id) return false;
  dropped = null;
  return true;
}

/**
 * A press on a sidebar row that may become a drag into the chat view: past a few pixels the row's
 * title follows the pointer, and letting go over the view opens the chat beside what is there.
 * Escape cancels. Only the main button of a mouse or pen, and only with room for another column.
 */
export function pressRow(e: PointerEvent, id: string, title: string): void {
  if (e.button !== 0 || e.pointerType === "touch" || e.ctrlKey || e.metaKey || e.shiftKey || !roomBeside.peek()) return;
  const x0 = e.clientX, y0 = e.clientY;
  let started = false;
  const move = (m: PointerEvent) => {
    if (!started) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < DRAG_PX) return;
      started = true;
      document.body.classList.add("is-dragging-chat");
    }
    chatDrag.value = { id, title, x: m.clientX, y: m.clientY, target: dropTargetAt(id, m.clientX, m.clientY) };
  };
  const stop = () => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", stop, true);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("is-dragging-chat");
    chatDrag.value = null;
  };
  const up = (u: PointerEvent) => {
    const target = started ? dropTargetAt(id, u.clientX, u.clientY) : null;
    if (started) {
      // The click comes in the same task as the release, if at all (not when let go elsewhere).
      dropped = id;
      setTimeout(() => { if (dropped === id) dropped = null; }, 0);
    }
    stop();
    if (target) openBeside(id, { at: target.at, replace: target.replace });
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

/** The dragged chat's title at the pointer, and the place it would open in. */
export function ChatDragLayer(): JSX.Element | null {
  const d = chatDrag.value;
  if (!d) return null;
  const t = d.target;
  return (
    <>
      {t ? (
        <div
          key={`${t.at} ${t.replace}`} class="split-drop" aria-hidden="true"
          style={{ left: `${t.box.left + 8}px`, top: `${t.box.top + 52}px`, width: `${Math.max(0, t.box.width - 16)}px`, height: `${Math.max(0, t.box.height - 60)}px` }}
        >
          <span class="split-drop-label">{t.replace ? "Open here" : "Open to the side"}</span>
        </div>
      ) : null}
      <div class="chat-drag" aria-hidden="true" style={{ left: `${d.x + LABEL_DX}px`, top: `${d.y + LABEL_DY}px` }}>{d.title}</div>
    </>
  );
}
