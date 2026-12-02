import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { commandKey } from "../keys";

/** "Fork from here" in a chat on a branch of its own: where the fork works. */
export interface ForkAsk {
  /** Your message number (from 0) to fork up to; none: the whole chat. */
  turn?: number;
  /** The button that asked, for where the menu opens. */
  under: DOMRect;
  branch: string;
}

const MENU_W = 260, MENU_ROW = 30, MENU_EDGE = 8;

/**
 * The question in the style of the rewind question: a fork of a chat on its own branch works in
 * your project folder, or on a new branch of its own that starts where this one is. Cancel holds
 * the focus first, so Enter alone forks nothing. Ctrl or Cmd with the click opens it beside.
 */
export function ForkMenu({ ask, onPick, onClose, leaving, onAnimationEnd }: {
  ask: ForkAsk; onPick: (worktree: boolean, beside: boolean) => void; onClose: (focusBack?: boolean) => void;
  leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("[data-cancel]")?.focus(); }, []);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(true); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving]);

  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const n = items.length;
    let next: number;
    switch (e.key) {
      case "ArrowDown": next = (at + 1) % n; break;
      case "ArrowUp": next = at <= 0 ? n - 1 : at - 1; break;
      case "Tab": e.preventDefault(); onClose(true); return;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    items[next]?.focus();
  };

  const [size, setSize] = useState({ w: MENU_W, h: 5 * MENU_ROW + 40 });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.width && r.height && (r.width !== size.w || r.height !== size.h)) setSize({ w: r.width, h: r.height });
  });
  let top = ask.under.bottom + 4, above = false;
  if (top + size.h > window.innerHeight - MENU_EDGE) { top = ask.under.top - 4 - size.h; above = true; }
  const left = Math.max(MENU_EDGE, Math.min(ask.under.right - size.w, window.innerWidth - MENU_EDGE - size.w));
  top = Math.max(MENU_EDGE, top);

  return (
    <div
      ref={ref} class={`row-menu fork-menu${leaving ? " is-leaving" : ""}`} role="menu" aria-label="Fork from here?"
      style={{ left: `${left}px`, top: `${top}px`, transformOrigin: above ? "100% 100%" : "100% 0", ...(above ? { "--pop-y": "4px" } : {}) }}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown}
    >
      <span class="row-menu-ask">Fork from here?</span>
      <p class="rewind-note">The copy goes on by itself. This chat works on <span class="mono">{ask.branch}</span>.</p>
      <button type="button" role="menuitem" onClick={(e) => onPick(false, commandKey(e))}>Fork in your folder</button>
      <button type="button" role="menuitem" onClick={(e) => onPick(true, commandKey(e))}>Fork on a new branch</button>
      <div class="row-menu-sep" role="separator" />
      <button type="button" role="menuitem" data-cancel onClick={() => onClose(true)}>Cancel</button>
    </div>
  );
}
