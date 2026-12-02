// What the quick entry window (quick.html) and the main window say to each other. The quick window
// never talks to the agent: it asks the main window, which runs the chat like any other and sends
// back what it shows (src/state/quick.ts). Both are this app's own pages, but what arrives is
// still checked, field by field, before it is used.

export type QuickTarget = { kind: "chat" } | { kind: "project"; cwd: string };

/** One choice in the window's "where" picker: a quick chat, or a recent project folder. */
export interface QuickPlace { key: string; label: string; hint: string; target: QuickTarget }

export type QuickStatus = "starting" | "running" | "waiting" | "done" | "error";

/** One question and its answer so far. */
export interface QuickTurn { question: string; answer: string }

/** What the window shows of its chat. */
export interface QuickSnapshot {
  chatId: string | null;
  title: string;
  /** Where it asks: the quick chat or the project's folder name. */
  place: string;
  turns: QuickTurn[];
  /** What the agent does right now (a step's title), while it runs. */
  step: string | null;
  status: QuickStatus;
  error: string | null;
}

export interface QuickInit {
  places: QuickPlace[];
  snapshot: QuickSnapshot | null;
  /** Why nothing can be asked right now (the agent is not running), or null. */
  down: string | null;
}

export interface QuickImage { data: string; mimeType: string }

export interface QuickAsk {
  text: string;
  target: QuickTarget;
  images: QuickImage[];
  /** Asked as a follow-up in the window's current chat. */
  followUp: boolean;
}

export const QUICK_EVENTS = {
  /** quick → main: the window (re)loaded and wants the places and its chat. */
  hello: "quick://hello",
  /** main → quick: QuickInit. */
  init: "quick://init",
  /** quick → main: QuickAsk. */
  ask: "quick://ask",
  /** quick → main: stop the running turn. */
  stop: "quick://stop",
  /** quick → main: start over with an empty window (the chat stays in LocalCode). */
  reset: "quick://reset",
  /** main → quick: QuickSnapshot, or null once reset. */
  state: "quick://state",
  /** shell → main: open this chat (after "Open in LocalCode"). */
  open: "quick://open",
  /** shell → quick: the window was shown (the shortcut, the tray). */
  shown: "quick://shown",
  /** shell → quick: the shortcut again while it has the focus: it goes. */
  dismiss: "quick://dismiss",
} as const;

/** The largest picture that goes along (the agent takes up to 20 MB; this keeps the event small). */
export const QUICK_IMAGE_MAX = 8 * 1024 * 1024;
/** The longest question that goes out. */
export const QUICK_TEXT_MAX = 20_000;
/** How many pictures go with one question. */
export const QUICK_IMAGES_MAX = 4;

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The base64 length of `bytes` bytes. */
const base64Len = (bytes: number) => Math.ceil(bytes / 3) * 4;

/** A QuickAsk from an event payload, or null when it is not one. */
export function readAsk(p: unknown): QuickAsk | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.text !== "string") return null;
  const text = o.text.trim();
  if (!text || text.length > QUICK_TEXT_MAX) return null;
  const t = o.target as Record<string, unknown> | null | undefined;
  let target: QuickTarget;
  if (t?.kind === "chat") target = { kind: "chat" };
  else if (t?.kind === "project" && typeof t.cwd === "string" && t.cwd.trim()) target = { kind: "project", cwd: t.cwd };
  else return null;
  const raw = Array.isArray(o.images) ? o.images : [];
  if (raw.length > QUICK_IMAGES_MAX) return null;
  const images: QuickImage[] = [];
  for (const im of raw) {
    const i = im as Record<string, unknown> | null;
    if (!i || typeof i.data !== "string" || typeof i.mimeType !== "string") return null;
    if (!IMAGE_TYPES.has(i.mimeType) || i.data.length > base64Len(QUICK_IMAGE_MAX) || !BASE64.test(i.data)) return null;
    images.push({ data: i.data, mimeType: i.mimeType });
  }
  return { text, target, images, followUp: o.followUp === true };
}

/** "Super" as the keyboard in front of you names it. */
export function shortcutLabel(shortcut: string, mac = /Mac/i.test(globalThis.navigator?.platform ?? "")): string {
  return shortcut.split("+").map((k) => (k === "Super" ? (mac ? "Cmd" : "Win") : k === "Alt" && mac ? "Option" : k)).join("+");
}
