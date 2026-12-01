import { signal } from "@preact/signals";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { version as appVersion } from "../../package.json";
import { demoMode, demoUpdated, demoUpdater, demoVersion, DEMO_NOTES } from "./updateDemo";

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
  /** The update preview (updateDemo.ts): nothing is downloaded or installed, nothing is recorded. */
  demo?: boolean;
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
  /** `at`: the step it stopped at, for the dialog's thread (download when not known). */
  | { kind: "failed"; message: string; at?: Step };

/** The steps on the update dialog's thread. */
export type Step = "download" | "verify" | "ready";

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

/** The announcement (UpdateDialog.tsx): open, or not. The banner stays as the quiet way back to it. */
export const updateDialog = signal(false);
/** The version the app restarts into while its farewell plays (Farewell.tsx); null otherwise. */
export const leaving = signal<string | null>(null);
/** This start is the first of a new version: the intro says so, then "What's new" (WhatsNew.tsx). */
export const justUpdated = signal<{ version: string; notes: string | null } | null>(null);

export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const CHECK_KEY = "localcode.appUpdateCheck";
const LATER_KEY = "localcode.appUpdateLater";
/** The version whose announcement opened by itself once, so it does not open at every start. */
const ANNOUNCED_KEY = "localcode.appUpdateAnnounced";
/** The version that ran last, to know a start is the first of a new one. */
const VERSION_KEY = "localcode.appVersion";
/** The notes of the update being installed, kept for "What's new" after the restart. */
const NOTES_KEY = "localcode.appUpdateNotes";
/** The longest a restart waits for its farewell, should the animation never report its end. */
const FAREWELL_LIMIT_MS = 4000;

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

/** Bytes as megabytes with one decimal, the way the download counts them ("12.4 MB"). */
export function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

/** The dialog's count: "12.4 of 41.6 MB", or the megabytes so far when the size is not known. */
export function amountText(downloaded: number, total: number | null): string {
  if (total) return `${(Math.min(downloaded, total) / 1e6).toFixed(1)} of ${megabytes(total)}`;
  return megabytes(downloaded);
}

/** Where the update is on the dialog's thread: the steps done, the one under way, and how far the line has grown (0 to 1). */
export interface ThreadState { done: number; current: Step | null; failed: Step | null; grown: number }
export const STEPS: Step[] = ["download", "verify", "ready"];

export function threadState(phase: Phase): ThreadState {
  switch (phase.kind) {
    case "available":
      return { done: 0, current: null, failed: null, grown: 0 };
    case "downloading": {
      // The plugin checks the signature once the last byte is in, before it answers.
      if (phase.total && phase.downloaded >= phase.total) return { done: 1, current: "verify", failed: null, grown: 0.5 };
      const share = phase.total ? Math.min(1, phase.downloaded / phase.total) : 0;
      return { done: 0, current: "download", failed: null, grown: share / 2 };
    }
    case "installing":
      return { done: 2, current: "ready", failed: null, grown: 1 };
    case "ready":
    case "restarting":
      return { done: 3, current: null, failed: null, grown: 1 };
    case "failed": {
      const at = phase.at ?? "download";
      const i = STEPS.indexOf(at);
      return { done: i, current: null, failed: at, grown: i / 2 };
    }
  }
}

const HIDDEN_TYPES = new Set(["chore", "ci", "build", "test", "style", "refactor", "release"]);
const GROUPS: Array<[string, string]> = [["feat", "New"], ["fix", "Fixed"], ["perf", "Faster"], ["docs", "Docs"]];

/**
 * The release notes (one commit subject per line) as Markdown for the dialog: grouped under New,
 * Fixed, Faster and Docs by their Conventional Commit type, the type itself taken off and the
 * first letter raised. Housekeeping (chore, ci, build, test, ...) is left out. Notes that do not
 * use the types stay as they are.
 */
export function formatNotes(notes: string | null): string {
  const lines = noteLines(notes);
  const typed = lines.map((l) => /^([a-z]+)(?:\([^)]*\))?(!)?:\s*(.+)$/.exec(l));
  if (!typed.some(Boolean)) return lines.map((l) => `- ${l}`).join("\n");
  const groups = new Map<string, string[]>();
  const add = (group: string, text: string) => { groups.set(group, [...(groups.get(group) ?? []), text]); };
  typed.forEach((m, i) => {
    if (!m) return add("Also", lines[i]);
    const [, type, , text] = m;
    if (HIDDEN_TYPES.has(type)) return;
    add(GROUPS.find(([t]) => t === type)?.[1] ?? "Also", text.charAt(0).toUpperCase() + text.slice(1));
  });
  return [...GROUPS.map(([, g]) => g), "Also"]
    .filter((g) => groups.has(g))
    .map((g) => `### ${g}\n\n${groups.get(g)!.map((t) => `- ${t}`).join("\n")}`)
    .join("\n\n");
}

/**
 * Formatted notes cut after `max` items: `head` to show, `rest` for "Show all" (its group's heading
 * repeated only where a new group starts), and how many items `rest` holds.
 */
export function splitNotes(markdown: string, max: number): { head: string; rest: string; hidden: number } {
  const head: string[] = [], rest: string[] = [];
  let shown = 0, hidden = 0, heading: string | null = null;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("### ")) { heading = line; continue; }
    if (!line.startsWith("- ")) continue;
    const into = shown < max ? head : rest;
    if (heading) { into.push(...(into.length ? ["", heading, ""] : [heading, ""])); heading = null; }
    into.push(line);
    if (into === head) shown++; else hidden++;
  }
  return { head: head.join("\n"), rest: rest.join("\n"), hidden };
}

/**
 * Whether this start is the first of a newer version than the one that ran before, with the notes
 * kept for it: from the install (rememberNotes) or else from the check that found it. Without a
 * record of the last version, a check that had found exactly this version counts too (the first
 * update after this was added).
 */
export function updatedFrom(
  last: string | null, current: string, kept: { version: string; notes: string | null } | null, cache: CheckCache | null,
): { version: string; notes: string | null } | null {
  const found = cache?.found?.version === current ? cache.found : null;
  const newer = last ? isNewer(current, last) : Boolean(found);
  if (!newer) return null;
  const notes = kept?.version === current ? kept.notes : found ? found.notes : null;
  return { version: current, notes };
}

function parseKept(raw: string | null): { version: string; notes: string | null } | null {
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (typeof v?.version !== "string" || (v.notes !== null && typeof v.notes !== "string")) return null;
    return { version: v.version, notes: v.notes };
  } catch {
    return null;
  }
}

/**
 * Called before the first render: notes the version that runs now and, when it is newer than the
 * last one, sets `justUpdated` (once). The update preview says so itself and leaves the records alone.
 */
export function detectUpdated(current = appVersion): void {
  if (demoMode()) {
    if (demoUpdated()) justUpdated.value = { version: demoVersion(current), notes: DEMO_NOTES };
    return;
  }
  const kept = parseKept(read(NOTES_KEY));
  justUpdated.value = updatedFrom(read(VERSION_KEY), current, kept, parseCheckCache(read(CHECK_KEY)));
  write(VERSION_KEY, current);
  if (kept && !isNewer(kept.version, current)) remove(NOTES_KEY);
}

/** Keeps the notes of the update about to be installed for "What's new" after the restart. */
function rememberNotes(u: AppUpdate): void {
  if (!api?.demo) write(NOTES_KEY, JSON.stringify({ version: u.version, notes: u.notes }));
}

export function openUpdateDialog(): void { updateDialog.value = true; }
export function closeUpdateDialog(): void { updateDialog.value = false; }
export function dismissUpdated(): void { justUpdated.value = null; }

// The farewell (Farewell.tsx) mounts a host while the app can show it; a restart then waits for its end.
let farewellHosts = 0;
let farewellEnd: (() => void) | null = null;
export function hostFarewell(): () => void {
  farewellHosts++;
  return () => { farewellHosts--; };
}
/** The farewell has played (or will not): the restart goes on. */
export function farewellDone(): void {
  const end = farewellEnd;
  farewellEnd = null;
  end?.();
}

/** "42%", or the megabytes so far when the size is not known. */
export function progressText(downloaded: number, total: number | null): string {
  if (total) return `${Math.floor((100 * downloaded) / total)}%`;
  return downloaded ? `${(downloaded / 1e6).toFixed(1)} MB` : "";
}

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* asks again next start */ } };
const remove = (key: string) => { try { localStorage.removeItem(key); } catch { /* stays until it is replaced */ } };
const message = (e: unknown) => (typeof e === "string" ? e : (e as { message?: string } | null)?.message ?? String(e));

/**
 * Offers `found` in the banner, unless it is not newer than this app or the user said Later to it.
 * The announcement opens by itself once per version (`announce`), and every time the user asked
 * for the check (`overruleLater`).
 */
function offer(found: { version: string; notes: string | null }, overruleLater: boolean, announce = false): void {
  if (!isNewer(found.version, appVersion)) return;
  if (!overruleLater && read(LATER_KEY) === found.version) return;
  // A download that is under way or done is not taken back by a check.
  const cur = appUpdate.value;
  if (cur && cur.version === found.version && cur.phase.kind !== "available" && cur.phase.kind !== "failed") return;
  appUpdate.value = { version: found.version, notes: found.notes, phase: { kind: "available" } };
  if (api?.demo || overruleLater || (announce && read(ANNOUNCED_KEY) !== found.version)) {
    if (!api?.demo) write(ANNOUNCED_KEY, found.version);
    updateDialog.value = true;
  }
}

/**
 * Called once at start: checks GitHub at most every six hours while the update check setting is
 * on. Fails silently: an offline start just tries again next time.
 */
export async function initUpdates(opts: { autoCheck: boolean; recover: () => void; api?: UpdaterApi | null; now?: number }): Promise<void> {
  const demo = opts.api === undefined ? demoMode() : null;
  api = opts.api === undefined ? (demo ? demoUpdater(demo, appVersion) : tauriUpdater()) : opts.api;
  if (!api) { updateStatus.value = { kind: "notSetUp" }; return; }
  api.onRestartFailed((msg) => {
    leaving.value = null;
    const cur = appUpdate.value;
    if (cur) appUpdate.value = { ...cur, phase: { kind: "failed", message: msg, at: "ready" } };
    opts.recover();
  });
  // The preview offers its pretend update at every start, except the one it restarted into.
  if (api.demo) {
    if (demo === "updated" || justUpdated.value) return;
    const r = await api.check();
    if (r.state === "available") offer({ version: r.version, notes: r.notes }, false, true);
    return;
  }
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
  if (found) offer(found, false, true);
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
  const busy = appUpdate.value.phase.kind;
  if (busy === "downloading" || busy === "installing" || busy === "restarting") return;
  setPhase({ kind: "downloading", downloaded: 0, total: null });
  try {
    const r = await api.download((e) => setPhase(e.event === "installing"
      ? { kind: "installing" }
      : { kind: "downloading", downloaded: e.downloaded, total: e.total }));
    if (r.installed) updateStaged.value = true;
    setPhase({ kind: "ready", installed: r.installed });
    if (appUpdate.value) rememberNotes(appUpdate.value);
  } catch (e) {
    setPhase({ kind: "failed", message: message(e), at: stepOf(appUpdate.value?.phase) });
  }
}

/** The step a download or install was at, for a failure there. */
function stepOf(phase: Phase | undefined): Step {
  if (phase?.kind === "installing") return "ready";
  return phase && threadState(phase).current === "verify" ? "verify" : "download";
}

export async function restartNow(): Promise<void> {
  const cur = appUpdate.value;
  if (!api) return;
  // macOS and Linux after Later on an installed update: the agent banner still restarts into it.
  if (!cur) { await api.restart().catch(() => { /* the agent banner stays */ }); return; }
  rememberNotes(cur);
  setPhase({ kind: "restarting" });
  updateDialog.value = false;
  // The farewell plays first (while the app can show one); the window then stays on its last frame.
  if (farewellHosts) {
    leaving.value = cur.version;
    await new Promise<void>((resolve) => {
      farewellEnd = resolve;
      setTimeout(farewellDone, FAREWELL_LIMIT_MS);
    });
  }
  try {
    await api.restart();
  } catch (e) {
    leaving.value = null;
    setPhase({ kind: "failed", message: message(e), at: "ready" });
  }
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
