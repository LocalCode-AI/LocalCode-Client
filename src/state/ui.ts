import { signal } from "@preact/signals";
import type { Area, ContentBlock } from "../acp/types";

/** View state that the agent never sees. */
export const sidebarOpen = signal(true);
/** Which header picker is open; the composer's /mode, /model and /think open them too. */
export const headerPicker = signal<"mode" | "model" | "thinking" | null>(null);
/** Files waiting to go with the next message (attach button, drops). */
export const attachments = signal<ContentBlock[]>([]);
/** Bumped to put the caret back into the composer. */
export const focusComposer = signal(0);
/** The command palette (Ctrl+K). */
export const paletteOpen = signal(false);
/** A chat whose title the header should start editing (the palette's "Rename chat"). */
export const renameRequest = signal<string | null>(null);
/** A short "Copied" line after a shortcut that has nothing else to show. */
export const statusNote = signal<string | null>(null);

const NOTE_MS = 1500;
let noteTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows `text` in the status line for a moment; longer for something worth reading, like a path. */
export function showNote(text: string, ms = NOTE_MS): void {
  statusNote.value = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { statusNote.value = null; }, ms);
}
/** A setting the settings page should scroll to and focus. */
export const focusSetting = signal<string | null>(null);

const AREA = "localcode.area";

function storedArea(): Area {
  try {
    const a = localStorage.getItem(AREA);
    return a === "chat" || a === "agents" ? a : "code";
  } catch { return "code"; }
}

/**
 * Which area the sidebar and the main view show: quick chats ("chat"), project chats ("code") or
 * chats with other agents ("agents").
 * It follows the open chat, and the app starts where it was left.
 */
export const area = signal<Area>(storedArea());

export function setAreaValue(next: Area): void {
  area.value = next;
  try { localStorage.setItem(AREA, next); } catch { /* not kept, the next start opens in Code */ }
}

const LAST_FOLDER = "localcode.lastFolder";

export function lastFolder(): string | null {
  try { return localStorage.getItem(LAST_FOLDER); } catch { return null; }
}

export function rememberFolder(cwd: string): void {
  try { localStorage.setItem(LAST_FOLDER, cwd); } catch { /* not kept, the dialog just starts elsewhere */ }
}

export interface Draft { text: string; files: ContentBlock[] }

// The composer's unsent text and files per chat, while the app runs.
const drafts = new Map<string, Draft>();

export function draftOf(chatId: string): Draft {
  return drafts.get(chatId) ?? { text: "", files: [] };
}

export function keepDraft(chatId: string, text: string, files: ContentBlock[]): void {
  if (text || files.length) drafts.set(chatId, { text, files });
  else drafts.delete(chatId);
}

export function addAttachments(blocks: ContentBlock[]): void {
  const seen = new Set(attachments.value.map(attachmentKey));
  attachments.value = [...attachments.value, ...blocks.filter((b) => !seen.has(attachmentKey(b)))];
}

export function attachmentKey(b: ContentBlock): string {
  if (b.type === "resource_link") return b.uri;
  if (b.type === "resource") return b.resource.uri;
  if (b.type === "image") return b.uri ?? b.data.slice(0, 64);
  return b.text;
}

export function attachmentName(b: ContentBlock): string {
  if (b.type === "resource_link") return b.name;
  const uri = b.type === "resource" ? b.resource.uri : b.type === "image" ? b.uri ?? "image" : "text";
  return decodeURIComponent(uri.split("/").pop() || uri);
}

/**
 * Text and files for a chat's composer to take over now (a message rewound back into it). The
 * composer of that chat clears it once taken; a chat not on screen finds the same in its draft.
 */
export const composerFill = signal<{ chatId: string; text: string; files: ContentBlock[] } | null>(null);

export function fillComposer(chatId: string, text: string, files: ContentBlock[]): void {
  keepDraft(chatId, text, files);
  composerFill.value = { chatId, text, files };
}

// The chat whose files `attachments` holds, and the composer holding them. With chats side by side
// every column has a composer, and only the focused one's files are in `attachments`; the others
// keep theirs in their draft.
let filesOwner: string | null = null;
let filesHolder: object | null = null;

/** Whether `attachments` holds the files of chat `id` right now (for that composer, `holder`). */
export function ownsFiles(id: string, holder?: object): boolean {
  return filesOwner === id && (holder === undefined || filesHolder === null || filesHolder === holder);
}

/**
 * `attachments` becomes chat `id`'s, held by composer `holder`: the files of the chat that had them
 * go back to its draft.
 */
export function takeFiles(id: string, holder?: object): void {
  if (filesOwner !== id) {
    if (filesOwner) keepDraft(filesOwner, draftOf(filesOwner).text, attachments.value);
    filesOwner = id;
    filesHolder = null;
    attachments.value = draftOf(id).files;
  }
  if (holder) filesHolder = holder;
}

/**
 * The composer holding `attachments` is gone: the next one to take them starts from its own draft.
 * A composer that no longer holds them (another took over) releases nothing.
 */
export function releaseFiles(holder?: object): void {
  if (holder !== undefined && filesHolder !== holder) return;
  filesOwner = null;
  filesHolder = null;
}

/**
 * A block of text for a chat's composer to take at its caret (the terminal's "Send selection to
 * chat"), on lines of its own. The composer of that chat clears it once taken.
 */
export const composerInsert = signal<{ chatId: string; text: string; n: number } | null>(null);
let inserts = 0;

/** `block` set into `text` between `from` and `to`, on lines of its own; the caret goes after it. */
export function withBlock(text: string, from: number, to: number, block: string): { text: string; caret: number } {
  const before = text.slice(0, from).replace(/[ \t]+$/, "");
  const after = text.slice(to).replace(/^[ \t]+/, "");
  const lead = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const head = before + lead + block + "\n";
  const tail = !after ? "" : after.startsWith("\n") ? after : `\n${after}`;
  return { text: head + tail, caret: head.length };
}

/** Puts `block` into chat `chatId`'s message: its composer when it shows, else its draft. */
export function insertIntoComposer(chatId: string, block: string): void {
  if (composerShown.has(chatId)) {
    composerInsert.value = { chatId, text: block, n: ++inserts };
    return;
  }
  const d = draftOf(chatId);
  keepDraft(chatId, withBlock(d.text, d.text.length, d.text.length, block).text, d.files);
}

// Chats whose composer is on screen (a composer says so while it shows).
const composerShown = new Map<string, number>();

/** A composer of chat `chatId` is on screen; returns the cleanup. */
export function composerShows(chatId: string): () => void {
  composerShown.set(chatId, (composerShown.get(chatId) ?? 0) + 1);
  return () => {
    const n = (composerShown.get(chatId) ?? 1) - 1;
    if (n > 0) composerShown.set(chatId, n); else composerShown.delete(chatId);
  };
}
