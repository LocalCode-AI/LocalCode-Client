import { signal } from "@preact/signals";

/** The sidebar's width when nobody has moved its edge. */
export const SIDEBAR_DEFAULT_PX = 248;
/** Narrower than this, the area switch and the chat titles get too tight. */
export const SIDEBAR_MIN_PX = 200;
export const SIDEBAR_MAX_PX = 440;
/** Let go this far left of the narrowest width and the sidebar closes, as Hide sidebar would. */
export const SIDEBAR_CLOSE_PX = SIDEBAR_MIN_PX - 56;

const KEY = "localcode.sidebarWidth";

export const clampSidebar = (px: number): number =>
  Math.round(Math.min(SIDEBAR_MAX_PX, Math.max(SIDEBAR_MIN_PX, Number.isFinite(px) ? px : SIDEBAR_DEFAULT_PX)));

function stored(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v ? clampSidebar(v) : SIDEBAR_DEFAULT_PX;
  } catch { return SIDEBAR_DEFAULT_PX; }
}

/** The sidebar's width in px, remembered per computer (a view preference the agent never sees). */
export const sidebarWidth = signal(stored());

/** Sets the width live, while the edge is dragged; `save` writes it down once the drag ends. */
export function setSidebarWidth(px: number, save = true): void {
  sidebarWidth.value = clampSidebar(px);
  if (!save) return;
  try {
    if (sidebarWidth.value === SIDEBAR_DEFAULT_PX) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(sidebarWidth.value));
  } catch { /* it is the default again next start */ }
}
