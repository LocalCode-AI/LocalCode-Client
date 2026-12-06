import { layout } from "../state/layout";
import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { SIDEBAR_CLOSE_PX, SIDEBAR_DEFAULT_PX, SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, setSidebarWidth, sidebarWidth } from "../state/sidebarWidth";
import { sidebarOpen } from "../state/ui";

const KEY_STEP = 16;
const KEY_STEP_BIG = 64;

/**
 * The sidebar's right edge, to make it wider or narrower: drag it, or focus it and use the arrow
 * keys (Shift for bigger steps); a double click brings back the usual width. Let go far enough to
 * the left and the sidebar closes, as Hide sidebar would; it opens again at the width it had.
 * It looks and answers like the edge between chats side by side (Split.tsx).
 */
export function SidebarEdge(): JSX.Element {
  const [dragging, setDragging] = useState(false);
  const [closing, setClosing] = useState(false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const start = e.clientX;
    const from = sidebarWidth.value;
    // Docked at the right (state/layout.ts), the edge is at its left: dragging left makes it wider.
    const flip = layout.peek().mode === "snap" && layout.peek().sidebar === "right" ? -1 : 1;
    let wants = from;
    setDragging(true);
    document.documentElement.classList.add("is-resizing");
    const drag = (m: PointerEvent) => {
      wants = from + (m.clientX - start) * flip;
      setClosing(wants < SIDEBAR_CLOSE_PX);
      setSidebarWidth(wants, false);
    };
    const end = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      document.documentElement.classList.remove("is-resizing");
      setDragging(false);
      setClosing(false);
      if (wants < SIDEBAR_CLOSE_PX) {
        // Closed by dragging: it comes back at the width it had before this drag.
        setSidebarWidth(from);
        sidebarOpen.value = false;
      } else setSidebarWidth(wants);
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP;
    if (e.key === "ArrowLeft") setSidebarWidth(sidebarWidth.value - step);
    else if (e.key === "ArrowRight") setSidebarWidth(sidebarWidth.value + step);
    else if (e.key === "Home") setSidebarWidth(SIDEBAR_MIN_PX);
    else if (e.key === "End") setSidebarWidth(SIDEBAR_MAX_PX);
    else return;
    e.preventDefault();
  };

  return (
    <div
      class={`side-edge${dragging ? " is-dragging" : ""}${closing ? " is-closing" : ""}`}
      role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Resize sidebar" title="Drag to resize, double click for the usual width"
      aria-valuemin={SIDEBAR_MIN_PX} aria-valuemax={SIDEBAR_MAX_PX} aria-valuenow={sidebarWidth.value}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDblClick={() => setSidebarWidth(SIDEBAR_DEFAULT_PX)}
    />
  );
}
