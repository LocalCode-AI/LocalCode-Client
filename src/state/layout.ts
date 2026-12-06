import { signal } from "@preact/signals";

/**
 * How the window is arranged, in two ways:
 * - snap: the sidebar and the preview rest at the left or the right edge, the chat between them;
 * - free: both float over the chat wherever you put them, at the size you give them.
 * Arranging is a mode of its own (Arrange.tsx), so the panels are never moved by accident. Kept on
 * this computer; Reset brings back the usual layout.
 */

export type LayoutMode = "snap" | "free";
export type Side = "left" | "right";
export type PanelId = "sidebar" | "preview";
export interface Box { x: number; y: number; w: number; h: number }
export interface Layout {
  mode: LayoutMode;
  sidebar: Side;
  preview: Side;
  float: Record<PanelId, Box>;
  /** The floating panel in front. */
  front: PanelId;
}

const KEY = "localcode.layout";
export const MIN_W = 220;
export const MIN_H = 200;

export function defaultFloat(win = { w: globalThis.innerWidth || 1280, h: globalThis.innerHeight || 800 }): Record<PanelId, Box> {
  return {
    sidebar: { x: 16, y: 56, w: 264, h: Math.max(MIN_H, Math.min(680, win.h - 88)) },
    preview: { x: Math.max(16, win.w - 520), y: 56, w: 480, h: Math.max(MIN_H, win.h - 88) },
  };
}

export const DEFAULT_LAYOUT: Layout = { mode: "snap", sidebar: "left", preview: "right", float: defaultFloat(), front: "preview" };

const isBox = (b: any): b is Box => b && [b.x, b.y, b.w, b.h].every((n) => typeof n === "number" && Number.isFinite(n));

export function readLayout(raw: string | null): Layout {
  try {
    const v = JSON.parse(raw ?? "null");
    if (!v || typeof v !== "object") return DEFAULT_LAYOUT;
    const side = (s: unknown, d: Side): Side => (s === "left" || s === "right" ? s : d);
    const f = defaultFloat();
    return {
      mode: v.mode === "free" ? "free" : "snap",
      sidebar: side(v.sidebar, "left"),
      preview: side(v.preview, "right"),
      float: { sidebar: isBox(v.float?.sidebar) ? v.float.sidebar : f.sidebar, preview: isBox(v.float?.preview) ? v.float.preview : f.preview },
      front: v.front === "sidebar" ? "sidebar" : "preview",
    };
  } catch { return DEFAULT_LAYOUT; }
}

const stored = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };

export const layout = signal<Layout>(readLayout(stored()));
/** Arranging the window: the bar on top, the zones to drop a panel on. */
export const arranging = signal(false);

export function setLayout(patch: Partial<Layout>): void {
  layout.value = { ...layout.value, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(layout.value)); } catch { /* private mode */ }
}

export function resetLayout(): void {
  layout.value = { ...DEFAULT_LAYOUT, float: defaultFloat() };
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}

export function dock(panel: PanelId, side: Side): void {
  setLayout({ [panel]: side } as Partial<Layout>);
}

/** A floating panel kept inside the window, at least its grip, and never below the smallest size. */
export function fitBox(b: Box, win = { w: globalThis.innerWidth || 1280, h: globalThis.innerHeight || 800 }): Box {
  const w = Math.max(MIN_W, Math.min(b.w, win.w));
  const h = Math.max(MIN_H, Math.min(b.h, win.h));
  return { w, h, x: Math.min(Math.max(b.x, 0), Math.max(0, win.w - 80)), y: Math.min(Math.max(b.y, 0), Math.max(0, win.h - 40)) };
}

export function moveFloat(panel: PanelId, b: Box): void {
  setLayout({ float: { ...layout.value.float, [panel]: fitBox(b) }, front: panel });
}

/** The columns of the window in snap mode: each panel at its side, the sidebar outermost. */
export function snapColumns(l: Pick<Layout, "sidebar" | "preview">, show: { sidebar: boolean; preview: boolean }): { columns: string; areas: string } {
  const left: string[] = [], right: string[] = [];
  if (show.sidebar) (l.sidebar === "left" ? left : right).push("side");
  if (show.preview) (l.preview === "left" ? left : right).unshift("pv");
  // The sidebar stays at the very edge on its side: on the left first, on the right last.
  left.sort((a) => (a === "side" ? -1 : 1));
  right.sort((a) => (a === "side" ? 1 : -1));
  const order = [...left, "main", ...right];
  const width = (a: string) => (a === "side" ? "min(var(--sidebar-w, 248px), 45vw)" : a === "pv" ? "var(--preview-w, 480px)" : "minmax(0, 1fr)");
  return { columns: order.map(width).join(" "), areas: `"${order.join(" ")}"` };
}

export function toggleArranging(): void {
  arranging.value = !arranging.value;
}
