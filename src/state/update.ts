import { signal } from "@preact/signals";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { version as appVersion } from "../../package.json";

// The app's own updates, from the latest GitHub release (src-tauri/src/update.rs does the
// checking, downloading and verifying). The agent's npm update check is for the terminal only:
// the bundled agent updates with the app.

/** What `update_check` answers. */
export type CheckResult =
  | { state: "notSetUp" }
  | { state: "upToDate"; current: string }
  | { state: "available"; version: string; current: string; notes: string | null };

export type DownloadEvent = { event: "progress"; downloaded: number; total: number | null } | { event: "installing" };

/** The Rust side; rejections carry a sentence to show. */
export interface UpdaterApi {
  check(): Promise<CheckResult>;
  /** Resolves once the update is in place (macOS, Linux) or ready for the restart (Windows). */
  download(onEvent: (e: DownloadEvent) => void): Promise<{ installed: boolean }>;
  /** Starts the close path; the app then restarts into the update. */
  restart(): Promise<void>;
  /** Drops a downloaded installer that waits for the restart (Windows), so it is not kept in memory. */
  discard(): Promise<void>;
  /** The window came back because the update could not be put in place. */
  onRestartFailed(cb: (message: string) => void): void;
}

export type Phase =
  | { kind: "available" }
  | { kind: "downloading"; downloaded: number; total: number | null }
  | { kind: "installing" }
  | { kind: "ready"; installed: boolean }
  | { kind: "restarting" }
  | { kind: "failed"; message: string };

export interface AppUpdate { version: string; notes: string | null; phase: Phase }

export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate"; version: string }
  | { kind: "available"; version: string }
  | { kind: "notSetUp" }
  | { kind: "error"; message: string };

/** The update banner; null while there is nothing to offer or after Later. */
export const appUpdate = signal<AppUpdate | null>(null);
/** The line in Settings > About. */
export const updateStatus = signal<UpdateStatus>({ kind: "idle" });
/**
 * macOS and Linux: the new version is in place. The shell refuses to restart the agent from its
 * files under this window, so the agent banner asks for the app's restart instead.
 */
export const updateStaged = signal(false);

export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const CHECK_KEY = "localcode.appUpdateCheck";
const LATER_KEY = "localcode.appUpdateLater";

let api: UpdaterApi | null = null;

/** The last automatic check and what it found, so a start within six hours needs no request. */
export interface CheckCache { at: number; found: { version: string; notes: string | null } | null }

export function parseCheckCache(raw: string | null): CheckCache | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (typeof v?.at !== "number") return null;
    const f = v.found;
    if (f !== null && (typeof f?.version !== "string" || (f.notes !== null && typeof f.notes !== "string"))) return null;
    return { at: v.at, found: f && { version: f.version, notes: f.notes } };
  } catch {
    return null;
  }
}

/** A clock that went backwards counts as due. */
export function checkDue(cache: CheckCache | null, now: number): boolean {
  return !cache || now < cache.at || now - cache.at >= CHECK_EVERY_MS;
}

/** Whether version `a` is newer than `b` ("1.2.3", tags like "v1.2.3" too). */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => (/(\d+)\.(\d+)\.(\d+)/.exec(v) ?? ["", "0", "0", "0"]).slice(1).map(Number);
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

/** The release notes (one commit subject per line, as Markdown list items) as plain lines. */
export function noteLines(notes: string | null): string[] {
  return (notes ?? "").split(/\r?\n/).map((l) => l.trim().replace(/^[-*]\s+/, "").trim()).filter(Boolean);
}

/** "42%", or the megabytes so far when the size is not known. */
export function progressText(downloaded: number, total: number | null): string {
  if (total) return `${Math.floor((100 * downloaded) / total)}%`;
  return downloaded ? `${(downloaded / 1e6).toFixed(1)} MB` : "";
}

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* asks again next start */ } };
const message = (e: unknown) => (typeof e === "string" ? e : (e as { message?: string } | null)?.message ?? String(e));

/** Offers `found` in the banner, unless it is not newer than this app or the user said Later to it. */
function offer(found: { version: string; notes: string | null }, overruleLater: boolean): void {
  if (!isNewer(found.version, appVersion)) return;
  if (!overruleLater && read(LATER_KEY) === found.version) return;
  // A download that is under way or done is not taken back by a check.
  const cur = appUpdate.value;
  if (cur && cur.version === found.version && cur.phase.kind !== "available" && cur.phase.kind !== "failed") return;
  appUpdate.value = { version: found.version, notes: found.notes, phase: { kind: "available" } };
}

/**
 * Called once at start: checks GitHub at most every six hours while the update check setting is
 * on. Fails silently: an offline start just tries again next time.
 */
export async function initUpdates(opts: { autoCheck: boolean; recover: () => void; api?: UpdaterApi | null; now?: number }): Promise<void> {
  api = opts.api === undefined ? tauriUpdater() : opts.api;
  if (!api) { updateStatus.value = { kind: "notSetUp" }; return; }
  api.onRestartFailed((msg) => {
    const cur = appUpdate.value;
    if (cur) appUpdate.value = { ...cur, phase: { kind: "failed", message: msg } };
    opts.recover();
  });
  if (!opts.autoCheck) return;
  const now = opts.now ?? Date.now();
  let cache = parseCheckCache(read(CHECK_KEY));
  if (checkDue(cache, now)) {
    let r: CheckResult;
    try { r = await api.check(); } catch { return; }
    if (r.state === "notSetUp") { updateStatus.value = { kind: "notSetUp" }; return; }
    cache = { at: now, found: r.state === "available" ? { version: r.version, notes: r.notes } : null };
    write(CHECK_KEY, JSON.stringify(cache));
  }
  const found = cache!.found && isNewer(cache!.found.version, appVersion) ? cache!.found : null;
  updateStatus.value = found ? { kind: "available", version: found.version } : { kind: "upToDate", version: appVersion };
  if (found) offer(found, false);
}

/** Settings > About: always asks GitHub, and shows what it finds even after Later. */
export async function checkNow(): Promise<void> {
  if (!api) { updateStatus.value = { kind: "notSetUp" }; return; }
  updateStatus.value = { kind: "checking" };
  try {
    const r = await api.check();
    if (r.state === "notSetUp") { updateStatus.value = { kind: "notSetUp" }; return; }
    if (r.state === "upToDate") { updateStatus.value = { kind: "upToDate", version: r.current }; return; }
    updateStatus.value = { kind: "available", version: r.version };
    offer({ version: r.version, notes: r.notes }, true);
  } catch (e) {
    updateStatus.value = { kind: "error", message: message(e) };
  }
}

/**
 * Hides the banner: an offered version for good, a downloaded one until the next start. A Windows
 * installer that waits for the restart is tens of MB, so it is dropped and Update downloads it again.
 */
export function later(): void {
  const cur = appUpdate.value;
  if (cur && (cur.phase.kind === "available" || cur.phase.kind === "failed")) write(LATER_KEY, cur.version);
  if (cur?.phase.kind === "ready" && !cur.phase.installed) api?.discard().catch(() => { /* then it stays until the app closes */ });
  appUpdate.value = null;
}

const setPhase = (phase: Phase) => {
  const cur = appUpdate.value;
  if (cur) appUpdate.value = { ...cur, phase };
};

export async function startUpdate(): Promise<void> {
  if (!api || !appUpdate.value) return;
  setPhase({ kind: "downloading", downloaded: 0, total: null });
  try {
    const r = await api.download((e) => setPhase(e.event === "installing"
      ? { kind: "installing" }
      : { kind: "downloading", downloaded: e.downloaded, total: e.total }));
    if (r.installed) updateStaged.value = true;
    setPhase({ kind: "ready", installed: r.installed });
  } catch (e) {
    setPhase({ kind: "failed", message: message(e) });
  }
}

export async function restartNow(): Promise<void> {
  if (!api) return;
  setPhase({ kind: "restarting" });
  try { await api.restart(); } catch (e) { setPhase({ kind: "failed", message: message(e) }); }
}

/** The commands in src-tauri/src/update.rs; null outside the desktop app. */
function tauriUpdater(): UpdaterApi | null {
  if (!("__TAURI_INTERNALS__" in window)) return null;
  return {
    check: () => invoke<CheckResult>("update_check"),
    download: (onEvent) => {
      const channel = new Channel<DownloadEvent>();
      channel.onmessage = onEvent;
      return invoke<{ installed: boolean }>("update_download", { onEvent: channel });
    },
    restart: () => invoke<void>("update_restart"),
    discard: () => invoke<void>("update_discard"),
    onRestartFailed: (cb) => { void listen<string>("update://failed", (e) => cb(e.payload)); },
  };
}
