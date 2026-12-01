import { keyLabel } from "../keys";

// What the tour says, where it points, and the geometry of its light (Tour.tsx draws it).

export interface TourStepDef {
  id: string;
  title: string;
  body: string;
  /** What it points at; without one (or when it is not on screen) the card stands in the middle. */
  target?: string;
  /** Keys worth knowing here, with what they do. */
  keys?: Array<[string, string]>;
  /** A small permission card, drawn, never a real one. */
  sample?: "permission";
}

export const TOUR_STEPS: TourStepDef[] = [
  {
    id: "welcome",
    title: "Welcome to LocalCode",
    body: "A coding agent that works on your computer, with a model you run yourself. Here is a short look around.",
  },
  {
    id: "areas",
    title: "Three areas",
    body: "Chat is for quick questions without a folder, Code works inside a project folder, and Agents brings in other coding agents.",
    target: '[data-tour="areas"]',
  },
  {
    id: "new-chat",
    title: "Start a chat",
    body: "New chat opens one in the area you are in. In Code you pick a project folder first, and LocalCode works only inside it.",
    target: '[data-tour="new-chat"]',
    keys: [[keyLabel("N"), "New chat"]],
  },
  {
    id: "composer",
    title: "Ask in your own words",
    body: "Say what you want done, and LocalCode works through it step by step.",
    target: ".composer",
    keys: [["/", "Commands"], ["@", "Files"], ["Enter", "Send"]],
  },
  {
    id: "permissions",
    title: "You stay in charge",
    body: "Before LocalCode changes a file or runs a command, it asks you on a card like this one.",
    sample: "permission",
  },
  {
    id: "agents",
    title: "Other agents",
    body: "Open Claude Code, Codex and other agents here, each in a folder you pick. They can talk to each other, too.",
    target: '[data-tour="areas"] .segment:last-of-type',
  },
  {
    id: "settings",
    title: "Make it yours",
    body: "Models, permissions and themes live in Settings. To see this tour again, choose \"Show the tour\" in the command palette.",
    target: '[data-tour="settings"]',
    keys: [[keyLabel(","), "Settings"], [keyLabel("K"), "Command palette"]],
  },
];

export interface Box { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }

/** The light's corner radius: the radius of what floats. */
export const RADIUS = 14;
/** How far the light's edge fades into the dim. */
export const FEATHER = 10;
/** Room around what it points at. */
export const PAD = 6;
/** Between the light's edge and the card. */
export const GAP = 14;
/** The card keeps this far from the window's edges. */
export const MARGIN = 16;
/** The closed light: hidden behind a card in the middle, smaller than any card. */
const CLOSED: Size = { width: 160, height: 72 };

/** The light around a target: padded, kept in the window, never smaller than its two corners. */
export function holeAround(r: Box, win: Size): Box {
  const min = 2 * RADIUS;
  let left = Math.round(r.left - PAD), top = Math.round(r.top - PAD);
  let right = Math.round(r.left + r.width + PAD), bottom = Math.round(r.top + r.height + PAD);
  left = Math.max(2, left); top = Math.max(2, top);
  right = Math.min(win.width - 2, right); bottom = Math.min(win.height - 2, bottom);
  if (right - left < min) right = left + min;
  if (bottom - top < min) bottom = top + min;
  return { left, top, width: right - left, height: bottom - top };
}

/** The closed light in the middle of the window, where a centred card covers it. */
export function closedHole(win: Size): Box {
  return {
    left: Math.round((win.width - CLOSED.width) / 2), top: Math.round((win.height - CLOSED.height) / 2),
    width: CLOSED.width, height: CLOSED.height,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Where the card stands: beside the light (right, then left), or under or over a wide one, kept in
 * the window; without a light, or where none fits, in the middle.
 */
export function placeCard(hole: Box | null, card: Size, win: Size): { left: number; top: number } {
  const centre = { left: Math.round((win.width - card.width) / 2), top: Math.round((win.height - card.height) / 2) };
  if (!hole) return centre;
  const gap = FEATHER + GAP;
  const maxLeft = win.width - MARGIN - card.width, maxTop = win.height - MARGIN - card.height;
  const midY = clamp(Math.round(hole.top + hole.height / 2 - card.height / 2), MARGIN, Math.max(MARGIN, maxTop));
  const midX = clamp(Math.round(hole.left + hole.width / 2 - card.width / 2), MARGIN, Math.max(MARGIN, maxLeft));
  const right = hole.left + hole.width + gap, left = hole.left - gap - card.width;
  const below = hole.top + hole.height + gap, above = hole.top - gap - card.height;
  const beside = [
    right <= maxLeft ? { left: right, top: midY } : null,
    left >= MARGIN ? { left, top: midY } : null,
  ];
  const over = [
    below <= maxTop ? { left: midX, top: below } : null,
    above >= MARGIN ? { left: midX, top: above } : null,
  ];
  // A wide target (the composer) keeps the card under or over it, where the eye already is.
  const order = hole.width > card.width * 1.5 ? [...over, ...beside] : [...beside, ...over];
  return order.find((p) => p !== null) ?? centre;
}

// A piece is 1 x 1 px (or a fixed corner) moved and stretched by transform alone, so the compositor
// glides it and nothing is laid out or repainted per frame. Every piece always has the same list of
// transform functions, so one state blends into the next piece by piece.
const tf = (x: number, y: number, sx = 1, sy = 1) =>
  `translate(${round(x)}px, ${round(y)}px) scale(${round(Math.max(0.01, sx))}, ${round(Math.max(0.01, sy))})`;
const round = (v: number) => Math.round(v * 100) / 100;

/** Shade pieces: four fading corners, four fading bands, four plain blocks, and the plug that closes the light. */
export const SHADE_PIECES = ["c-tl", "c-tr", "c-bl", "c-br", "b-t", "b-b", "b-l", "b-r", "o-t", "o-b", "o-l", "o-r", "plug"] as const;
/** The hairline round the light: four arcs and four lines. */
export const RING_PIECES = ["r-tl", "r-tr", "r-bl", "r-br", "r-t", "r-b", "r-l", "r-r"] as const;

export type ShadePiece = typeof SHADE_PIECES[number];
export type RingPiece = typeof RING_PIECES[number];

/**
 * The dim round a light, as transforms. The corners and bands fade from clear at the light's edge
 * to full over FEATHER px; the plain blocks overlap them by a pixel (they are opaque inside the
 * shade, so the overlap never shows as a seam).
 */
export function shadeTransforms(h: Box, win: Size): Record<ShadePiece, string> {
  const r = RADIUS, f = FEATHER, o = 1;
  const L = h.left, T = h.top, R = h.left + h.width, B = h.top + h.height;
  const W = win.width, H = win.height;
  return {
    "c-tl": tf(L - f, T - f),
    "c-tr": tf(R - r, T - f),
    "c-bl": tf(L - f, B - r),
    "c-br": tf(R - r, B - r),
    "b-t": tf(L + r, T - f, h.width - 2 * r, 1),
    "b-b": tf(L + r, B, h.width - 2 * r, 1),
    "b-l": tf(L - f, T + r, 1, h.height - 2 * r),
    "b-r": tf(R, T + r, 1, h.height - 2 * r),
    "o-t": tf(0, 0, W, T - f + o),
    "o-b": tf(0, B + f - o, W, H - (B + f - o)),
    "o-l": tf(0, T - f, L - f + o, h.height + 2 * f),
    "o-r": tf(R + f - o, T - f, W - (R + f - o), h.height + 2 * f),
    plug: tf(L - f, T - f, h.width + 2 * f, h.height + 2 * f),
  };
}

/** The hairline round a light, as transforms. */
export function ringTransforms(h: Box): Record<RingPiece, string> {
  const r = RADIUS;
  const L = h.left, T = h.top, R = h.left + h.width, B = h.top + h.height;
  return {
    "r-tl": tf(L, T),
    "r-tr": tf(R - r, T),
    "r-bl": tf(L, B - r),
    "r-br": tf(R - r, B - r),
    "r-t": tf(L + r, T, h.width - 2 * r, 1),
    "r-b": tf(L + r, B - 1, h.width - 2 * r, 1),
    "r-l": tf(L, T + r, 1, h.height - 2 * r),
    "r-r": tf(R - 1, T + r, 1, h.height - 2 * r),
  };
}

/** `--scrim` split into an opaque colour and its alpha: the shade's pieces are opaque, the layer holds the alpha. */
export function splitScrim(value: string): { colour: string; alpha: number } {
  const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+)(%?))?\s*\)/.exec(value);
  if (!m) return { colour: "rgb(5 7 10)", alpha: 0.62 };
  const a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  return { colour: `rgb(${m[1]} ${m[2]} ${m[3]})`, alpha: Math.max(0, Math.min(1, a)) };
}

/**
 * How much the tour dims: the scrim, but never lighter than this. A dialog covers most of what it
 * dims; the tour's small card stands over the app, which must step back for it to read (Light's
 * scrim alone leaves the greeting behind the card at full strength).
 */
export const TOUR_DIM_MIN = 0.4;
