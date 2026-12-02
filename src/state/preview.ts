import { computed, effect, signal } from "@preact/signals";
import { agentClient, booted } from "./app";
import { sidebarWidth } from "./sidebarWidth";
import { sidebarOpen } from "./ui";

/**
 * The preview: a panel at the window's right edge that shows a web app running on this computer
 * (a dev server a chat started, or an address typed in) or a file of a chat's project (a page, an
 * SVG, a picture, Markdown). It is a frame for this computer only: addresses of other computers
 * are refused here, and the window's content policy (frame-src in tauri.conf.json) refuses them
 * again for anything the frame navigates to by itself. The frame is sandboxed and on another
 * origin than the app, so the page in it cannot reach the app or its commands.
 */

/** Hosts the preview shows; anything else is another computer. */
export const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

export type PreviewSize = "phone" | "tablet" | "wide";
/** Device widths in CSS px (portrait); "wide" fills the panel. */
export const DEVICE_WIDTH: Record<Exclude<PreviewSize, "wide">, number> = { phone: 390, tablet: 820 };
export const SIZE_LABEL: Record<PreviewSize, string> = { phone: "Phone", tablet: "Tablet", wide: "Wide" };

/** What the preview shows: an address, or a file of a chat's folder that the agent hands out. */
export type PreviewSource =
  | { kind: "address"; url: string; job?: { chatId: string; jobId: string } }
  | { kind: "file"; chatId: string; path: string };

/** A source as it shows now: the frame's address, or Markdown to draw, or why it cannot show. */
export interface PreviewView {
  source: PreviewSource;
  /** The frame's address; null while a file is being asked for or for Markdown. */
  frame: string | null;
  /** The address bar's text: the address, or the file's name. */
  label: string;
  markdown?: string;
  error?: string;
  /** Counts loads asked for, so the frame loads again (Reload) even at the same address. */
  load: number;
}

export const preview = signal<PreviewView | null>(null);
export const previewSize = signal<PreviewSize>("wide");

/** The panel's width when nobody has moved its edge. */
export const PREVIEW_DEFAULT_PX = 480;
export const PREVIEW_MIN_PX = 340;
export const PREVIEW_MAX_PX = 1400;
/** The chats keep at least this much beside the panel; less, and the panel covers them. */
export const CHATS_MIN_PX = 380;

const WIDTH_KEY = "localcode.previewWidth";
const VIEW_KEY = "localcode.preview";

export const clampPreview = (px: number): number =>
  Math.round(Math.min(PREVIEW_MAX_PX, Math.max(PREVIEW_MIN_PX, Number.isFinite(px) ? px : PREVIEW_DEFAULT_PX)));

function storedWidth(): number {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY));
    return v ? clampPreview(v) : PREVIEW_DEFAULT_PX;
  } catch { return PREVIEW_DEFAULT_PX; }
}

/** The panel's width as set, remembered per computer. */
export const previewWidth = signal(storedWidth());
/** The window's width, kept here so the panel's room can follow it. */
export const previewWindow = signal(typeof window === "undefined" ? 0 : window.innerWidth);

/** Sets the width live while the edge is dragged; `save` writes it down once the drag ends. */
export function setPreviewWidth(px: number, save = true): void {
  previewWidth.value = clampPreview(px);
  if (!save) return;
  try {
    if (previewWidth.value === PREVIEW_DEFAULT_PX) localStorage.removeItem(WIDTH_KEY);
    else localStorage.setItem(WIDTH_KEY, String(previewWidth.value));
  } catch { /* the usual width next start */ }
}

/**
 * How the panel sits in a window `win` wide next to a sidebar `side` wide: its width, and whether
 * it covers the chats (when they would keep less than CHATS_MIN_PX beside it).
 */
export function previewLayout(win: number, side: number, wanted: number): { width: number; cover: boolean } {
  const room = win - side - CHATS_MIN_PX;
  if (room >= PREVIEW_MIN_PX) return { width: Math.min(clampPreview(wanted), room), cover: false };
  return { width: Math.max(0, win - side), cover: true };
}

export const previewShown = computed(() => preview.value !== null);
export const previewPlace = computed(() => previewLayout(previewWindow.value, sidebarOpen.value ? sidebarWidth.value : 0, previewWidth.value));
/** The width the panel takes from the chats beside it (0 when closed or covering them). */
export const previewTaken = computed(() => (preview.value && !previewPlace.value.cover ? previewPlace.value.width : 0));

/**
 * An address the preview may show, as it will show it; or why not. Without a scheme it is http
 * (`localhost:5173`), a bare port is on localhost (`5173`). Only this computer: localhost,
 * 127.0.0.1 and [::1], on any port, over http or https, without a user or password, and never the
 * app's own page (`own`, the app's origin).
 */
export function previewAddress(input: string, own: string = typeof location === "undefined" ? "" : location.origin): { url: string } | { error: string } {
  let text = input.trim();
  if (!text) return { error: "Type an address, such as localhost:5173." };
  if (/^\d{1,5}$/.test(text)) text = `localhost:${text}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let u: URL;
  try { u = new URL(text); } catch { return { error: "That is not an address." }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "Only http and https addresses open here." };
  if (!(LOCAL_HOSTS as readonly string[]).includes(u.hostname)) {
    return { error: "Only addresses on this computer open here: localhost, 127.0.0.1 or [::1]." };
  }
  if (u.username || u.password) return { error: "Addresses with a user name or password do not open here." };
  if (u.port === "0") return { error: "No server listens on port 0." };
  if (own && isOwn(u, own)) return { error: "That is LocalCode itself." };
  return { url: u.href };
}

/** Whether `u` is the app's own page: its origin, or (in development) another name for its local port. */
function isOwn(u: URL, own: string): boolean {
  let o: URL;
  try { o = new URL(own); } catch { return false; }
  if (u.origin === o.origin) return true;
  const port = (x: URL) => x.port || (x.protocol === "https:" ? "443" : "80");
  return (LOCAL_HOSTS as readonly string[]).includes(o.hostname) && o.protocol === u.protocol && port(o) === port(u);
}

/**
 * The address the frame loads. [::1] goes as localhost, which reaches the same server: the
 * window's content policy can only name hosts by name or IPv4 address.
 */
export function frameAddress(url: string): string {
  const u = new URL(url);
  if (u.hostname === "[::1]") u.hostname = "localhost";
  return u.href;
}

let asking = 0;

/** Shows `source` in the preview (opening it), loading what it needs. */
export async function openPreview(source: PreviewSource): Promise<void> {
  const ask = ++asking;
  if (source.kind === "address") {
    const ok = previewAddress(source.url);
    preview.value = "error" in ok
      ? { source, frame: null, label: source.url, error: ok.error, load: nextLoad() }
      : { source: { ...source, url: ok.url }, frame: frameAddress(ok.url), label: ok.url, load: nextLoad() };
    return;
  }
  const name = source.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || source.path;
  preview.value = { source, frame: null, label: name, load: nextLoad() };
  const c = agentClient();
  const fail = (error: string) => { if (ask === asking) preview.value = { source, frame: null, label: name, error, load: nextLoad() }; };
  if (!c) return fail("The agent is not running.");
  try {
    const r = await c.request<{ kind?: unknown; url?: unknown; text?: unknown; name?: unknown }>("_localcode/preview/serve", { sessionId: source.chatId, path: source.path });
    if (ask !== asking) return;
    const label = typeof r?.name === "string" && r.name ? r.name : name;
    if (r?.kind === "markdown" && typeof r.text === "string") {
      preview.value = { source, frame: null, label, markdown: r.text, load: nextLoad() };
      return;
    }
    // Only an address of this computer, even from the agent.
    const ok = r?.kind === "page" && typeof r.url === "string" ? previewAddress(r.url) : null;
    if (!ok || "error" in ok) return fail("The agent sent no address to show.");
    preview.value = { source, frame: frameAddress(ok.url), label, load: nextLoad() };
  } catch (e) {
    const msg = (e as { message?: unknown })?.message;
    fail(typeof msg === "string" && msg ? msg : `Could not open ${name}.`);
  }
}

let loads = 0;
const nextLoad = () => ++loads;

/** Goes to an address typed into the bar; false (and the reason) when it may not show. */
export function goTo(input: string): string | null {
  const ok = previewAddress(input);
  if ("error" in ok) return ok.error;
  void openPreview({ kind: "address", url: ok.url });
  return null;
}

/** Loads what shows again: the address in the bar, or the file afresh from the agent. */
export function reloadPreview(): void {
  const v = preview.value;
  if (!v) return;
  if (v.source.kind === "file") { void openPreview(v.source); return; }
  preview.value = { ...v, load: nextLoad() };
}

export function closePreview(): void {
  asking++;
  preview.value = null;
}

/** Opens the preview empty, ready for an address, or closes it. */
export function togglePreview(): void {
  if (preview.value) closePreview();
  else preview.value = { source: { kind: "address", url: "" }, frame: null, label: "", load: nextLoad() };
}

/** What a kept preview may come back as: a source of the right shape, or null. */
export function readKept(raw: string | null): { source: PreviewSource; size: PreviewSize } | null {
  let v: unknown;
  try { v = JSON.parse(raw ?? "null"); } catch { return null; }
  const o = v as { source?: Record<string, unknown>; size?: unknown } | null;
  const s = o?.source;
  if (!s || typeof s !== "object") return null;
  const size: PreviewSize = o!.size === "phone" || o!.size === "tablet" ? o!.size : "wide";
  if (s.kind === "address" && typeof s.url === "string") {
    const j = s.job as { chatId?: unknown; jobId?: unknown } | undefined;
    const job = j && typeof j.chatId === "string" && typeof j.jobId === "string" ? { chatId: j.chatId, jobId: j.jobId } : undefined;
    return { source: { kind: "address", url: s.url, ...(job ? { job } : {}) }, size };
  }
  if (s.kind === "file" && typeof s.chatId === "string" && typeof s.path === "string" && s.path) {
    return { source: { kind: "file", chatId: s.chatId, path: s.path }, size };
  }
  return null;
}

/**
 * A reload of the page (not a new start of the app) brings the preview back as it was: what it
 * showed and at which size. A file is asked for again, so it comes from the agent that runs now.
 * Kept in sessionStorage; written only once the kept one has had its chance to come back.
 */
function keepOverReload(): () => void {
  let stopSave: (() => void) | null = null;
  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(VIEW_KEY); } catch { /* nothing kept */ }
    const kept = readKept(raw);
    if (kept && !preview.peek()) {
      previewSize.value = kept.size;
      if (kept.source.kind === "address" && !kept.source.url) togglePreview();
      else void openPreview(kept.source);
    }
    stopSave = effect(() => {
      const v = preview.value;
      const value = v ? JSON.stringify({ source: v.source, size: previewSize.value }) : null;
      try {
        if (value) sessionStorage.setItem(VIEW_KEY, value);
        else sessionStorage.removeItem(VIEW_KEY);
      } catch { /* a reload starts without it */ }
    });
  };
  const stopBoot = booted.subscribe((on) => { if (on) queueMicrotask(restore); });
  return () => { stopBoot(); stopSave?.(); };
}

/** Follows the window's width and keeps the preview over a reload. Returns the cleanup. */
export function installPreview(): () => void {
  let raf = 0;
  const resize = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; previewWindow.value = window.innerWidth; });
  };
  previewWindow.value = window.innerWidth;
  window.addEventListener("resize", resize);
  const stopKeep = keepOverReload();
  return () => {
    stopKeep();
    window.removeEventListener("resize", resize);
    cancelAnimationFrame(raf);
  };
}

/** The file kinds "Open in preview" offers on a step; the agent decides again. */
const PREVIEWABLE = /\.(html?|svg|png|jpe?g|gif|webp|avif|bmp|ico|md|markdown)$/i;
export const canPreviewFile = (path: string | undefined): path is string => !!path && PREVIEWABLE.test(path);

// http(s)://localhost, 127.0.0.1, 0.0.0.0, [::1] or [::], a port and a path, as a dev server prints them.
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?![\w-]|\.\w)(?::\d{1,5})?(?:\/[^\s'"<>`)\]]*)?/gi;

/**
 * The addresses of this computer in a command's output, first seen first, as the preview shows
 * them (0.0.0.0 and [::], a server listening everywhere, as localhost). The agent finds them
 * itself (JobView.urls); this reads them from the output of an older one.
 */
export function findAddresses(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LOCAL_URL)) {
    let u: URL;
    try { u = new URL(m[0].replace(/[.,;:!?]+$/, "")); } catch { continue; }
    if (u.hostname === "0.0.0.0" || u.hostname === "[::]") u.hostname = "localhost";
    const ok = previewAddress(u.href, "");
    if ("url" in ok && !out.includes(ok.url)) out.push(ok.url);
  }
  return out;
}

/** The address a running command offers to preview: the first the agent saw, else one in `output`. */
export function jobAddress(job: { state: string; urls?: string[] }, output: string | null): string | null {
  if (job.state !== "running") return null;
  for (const u of job.urls ?? []) {
    const ok = typeof u === "string" ? previewAddress(u) : null;
    if (ok && "url" in ok) return ok.url;
  }
  return output ? findAddresses(output)[0] ?? null : null;
}
