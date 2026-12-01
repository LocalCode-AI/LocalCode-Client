// The setup's decisions and words, without any window: what kind of install this is, what the
// buttons say, how a phase event changes the progress, and how paths are shown.

export type Mode = "install" | "update" | "reinstall" | "downgrade";
export type Phase = "prepare" | "copy" | "shortcuts" | "done";
export type StepState = "pending" | "running" | "done" | "failed";
export type Demo = "install" | "update";

export const PHASES: Phase[] = ["prepare", "copy", "shortcuts", "done"];
export const PHASE_LABEL: Record<Phase, string> = { prepare: "Prepare", copy: "Copy", shortcuts: "Shortcuts", done: "Done" };

export interface Installed { version: string; dir: string }

/** What the setup knows when it opens (setup_info in lib.rs). */
export interface Info {
  demo: Demo | null;
  /** The version this setup installs. */
  version: string;
  /** Whether this build carries the app; without it only the preview works. */
  payload: boolean;
  existing: Installed | null;
  defaultDir: string;
  home: string;
}

/** A phase event from the install (`setup://phase`). */
export interface PhaseEvent { phase: Phase; state: "running" | "done" | "failed"; detail?: string | null }

export interface Progress {
  steps: Record<Phase, StepState>;
  /** A failure's reason or a note, per phase. */
  notes: Partial<Record<Phase, string>>;
}

/** `a` against `b` as versions (x.y.z, a pre-release below its release). Same rule as plan.rs. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const split = (v: string) => {
    const [core, pre] = v.trim().replace(/^v/, "").split(/-(.*)/s);
    return { nums: core.split(".").map((n) => parseInt(n, 10) || 0), pre: pre || null };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const p = x.nums[i] ?? 0, q = y.nums[i] ?? 0;
    if (p !== q) return p > q ? 1 : -1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre > y.pre ? 1 : -1;
}

export function modeFor(version: string, existing: Installed | null): Mode {
  if (!existing) return "install";
  const c = compareVersions(version, existing.version);
  return c > 0 ? "update" : c === 0 ? "reinstall" : "downgrade";
}

/** The main button's words. */
export function primaryLabel(mode: Mode, version: string): string {
  switch (mode) {
    case "install": return "Install";
    case "update": return `Update to ${version}`;
    case "reinstall": return "Reinstall";
    case "downgrade": return `Install ${version} anyway`;
  }
}

/** A greeting: words in order, the one in `em` set italic and quieter (the display serif's way). */
export interface Words { words: string[]; em: number }

export interface WelcomeText { greeting: Words; line: string; foot: string }

export function welcomeText(mode: Mode, version: string, existing: Installed | null): WelcomeText {
  const old = existing?.version ?? "";
  switch (mode) {
    case "install":
      return {
        greeting: { words: ["Welcome", "to", "LocalCode"], em: 2 },
        line: "The coding agent in a window, with the model on your own machine.",
        foot: "No admin rights needed",
      };
    case "update":
      return {
        greeting: { words: ["A", "new", "version", "is", "here"], em: 2 },
        line: `You have ${old} installed. Your chats and settings stay as they are.`,
        foot: "Updates in place",
      };
    case "reinstall":
      return {
        greeting: { words: ["LocalCode", "is", "installed"], em: 2 },
        line: `Version ${version} is on this computer already. Install it again to repair it.`,
        foot: "Your chats and settings stay as they are",
      };
    case "downgrade":
      return {
        greeting: { words: ["A", "newer", "version", "is", "here"], em: 2 },
        line: `You have ${old} installed. This setup brings ${version}, which is older.`,
        foot: "Your chats and settings stay as they are",
      };
  }
}

export function installTitle(mode: Mode): Words {
  return mode === "update" ? { words: ["Updating", "LocalCode"], em: 1 } : { words: ["Installing", "LocalCode"], em: 1 };
}

export const DONE_GREETING: Words = { words: ["LocalCode", "is", "ready."], em: 2 };

export function doneLine(mode: Mode, version: string, opening: boolean, demo: boolean): string {
  if (demo) return opening ? "This was a preview, nothing was installed. It closes now." : "This was a preview, nothing was installed.";
  if (opening) return "Opening LocalCode…";
  return mode === "update" ? `Updated to ${version}. Open it now, or find it in the Start menu.` : "Find it in the Start menu, or open it now.";
}

/** What a step says under its name, from its state (a failure's reason comes from the event). */
export function stepDetail(phase: Phase, state: StepState, ctx: { mode: Mode; dir: string; desktop: boolean; version: string }, note?: string): string {
  if (note && (state === "failed" || state === "done")) return note;
  if (state === "pending") return "";
  const update = ctx.mode === "update";
  const running = state === "running";
  switch (phase) {
    case "prepare": return running ? "Checking the package" : "Package verified";
    case "copy": return running ? `Copying files to ${ctx.dir}` : "Files in place";
    case "shortcuts":
      if (update) return running ? "Keeping your shortcuts" : "Shortcuts kept";
      return ctx.desktop
        ? (running ? "Start menu and desktop" : "Start menu and desktop ready")
        : (running ? "Start menu" : "Start menu ready");
    case "done": return running ? "Checking the installation" : `LocalCode ${ctx.version} is installed`;
  }
}

export function freshProgress(): Progress {
  return { steps: { prepare: "pending", copy: "pending", shortcuts: "pending", done: "pending" }, notes: {} };
}

/** A phase event applied; events for phases already past are kept as they come (they never go back). */
export function applyPhase(p: Progress, e: PhaseEvent): Progress {
  if (!PHASES.includes(e.phase)) return p;
  const steps = { ...p.steps, [e.phase]: e.state };
  const notes = { ...p.notes };
  if (e.detail) notes[e.phase] = e.detail;
  else if (e.state === "running") delete notes[e.phase];
  return { steps, notes };
}

/** The phase that failed, if one did. */
export function failedPhase(p: Progress): Phase | null {
  return PHASES.find((ph) => p.steps[ph] === "failed") ?? null;
}

export function finished(p: Progress): boolean {
  return PHASES.every((ph) => p.steps[ph] === "done");
}

/** A path as the window shows it: the home folder as `~`. */
export function displayPath(path: string, home: string): string {
  const h = home.replace(/[\\/]+$/, "");
  if (h && path.toLowerCase().startsWith(h.toLowerCase() + "\\")) return "~" + path.slice(h.length);
  if (h && path.toLowerCase() === h.toLowerCase()) return "~";
  return path;
}

/** A version a step older than `v`, for the preview's made-up update. */
export function olderVersion(v: string): string {
  const [maj = 0, min = 0, pat = 0] = v.split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  if (pat > 0) return `${maj}.${min}.${pat - 1}`;
  if (min > 0) return `${maj}.${min - 1}.4`;
  return maj > 0 ? `${maj - 1}.9.0` : "0.0.1";
}
