import { signal } from "@preact/signals";
import type {
  AutomationInput, AutomationMode, AutomationRunNotice, AutomationSchedule, AutomationsList, AutomationView, ChatSummary,
} from "../acp/types";
import { activeId, adoptChat, agentClient, booted, chats, onAgentNotification, page, refreshChats } from "./app";
import { chatKind } from "./group";
import { notifyEvent } from "./notify";
import { showNote } from "./ui";

// Automations (src/automations in the CLI): tasks the agent runs on a schedule while the app is
// open, each run in a chat of its own. This module lists them, keeps the one open in the editor and
// follows the agent's notifications: a run that starts puts its chat into the list before its first
// step shows, one that fails tells you even when the window is in the background.

export const automations = signal<AutomationView[]>([]);
/** False until the first list arrives. */
export const automationsLoaded = signal(false);
export const automationsError = signal<string | null>(null);
/** Whether this app's agent keeps the clock; false while another LocalCode keeps it. */
export const automationsClock = signal(true);

export type ScheduleKind = AutomationSchedule["kind"];
/** The words a run may use without asking, as in script mode's --allow. */
export const ALLOW_WORDS = ["edit", "shell", "git", "web"] as const;
export const ALLOW_LABEL: Record<(typeof ALLOW_WORDS)[number], string> = {
  edit: "File changes", shell: "Shell commands", git: "Git commits and branches", web: "Web requests",
};
export const NAME_MAX = 60;
const PROMPT_MAX = 20_000;
const ALLOW_MAX = 20;

/** The automation open in the editor; kept here (and across a reload) so leaving the page keeps it. */
export interface AutomationDraft {
  /** null for a new one. */
  id: string | null;
  name: string;
  cwd: string;
  prompt: string;
  kind: ScheduleKind;
  /** HH:MM, for daily and weekdays. */
  time: string;
  /** Hours, as typed. */
  every: string;
  /** A local date and time as YYYY-MM-DDTHH:MM, for once. */
  at: string;
  /** Counted from here, for every N hours (the saved one's, so saving it unchanged keeps its times). */
  from?: number;
  mode: AutomationMode;
  /** Words of ALLOW_WORDS that are on. */
  words: string[];
  /** Commands and tool names, one per line. */
  more: string;
  enabled: boolean;
  busy: boolean;
  error: string | null;
  ask: "delete" | null;
}

export const automationDraft = signal<AutomationDraft | null>(null);

const NOT_RUNNING = "The agent is not running.";
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const pad = (n: number) => String(n).padStart(2, "0");

/** A time as the datetime-local field shows it: 2026-12-24T18:00. */
export function localInput(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 2026-12-24T18:00 as local time; NaN when it is not one. */
export function parseLocalInput(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return NaN;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const t = new Date(y, mo - 1, d, h, mi);
  return t.getMonth() === mo - 1 && t.getDate() === d ? t.getTime() : NaN;
}

/** The project folder a new automation starts in: the open chat's, else the newest project chat's. */
function defaultFolder(): string {
  const open = chats.peek().find((c) => c.id === activeId.peek());
  if (open && chatKind(open) === "code" && !open.agent) return open.worktree?.project ?? open.cwd;
  const newest = chats.peek().find((c) => chatKind(c) === "code" && !c.agent);
  return newest ? newest.worktree?.project ?? newest.cwd : "";
}

/** An empty editor for a new automation: daily at 09:00, in the folder you work in. */
export function newDraft(now = Date.now()): AutomationDraft {
  return {
    id: null, name: "", cwd: defaultFolder(), prompt: "", kind: "daily", time: "09:00", every: "4",
    at: localInput(now + 3_600_000), mode: "build", words: [], more: "", enabled: true, busy: false, error: null, ask: null,
  };
}

/** The editor for a saved automation. */
export function draftOf(a: AutomationView, now = Date.now()): AutomationDraft {
  const s = a.schedule;
  const words = a.allow.filter((x) => (ALLOW_WORDS as readonly string[]).includes(x));
  return {
    id: a.id, name: a.name, cwd: a.cwd, prompt: a.prompt, kind: s.kind,
    time: s.kind === "daily" || s.kind === "weekdays" ? s.time : "09:00",
    every: s.kind === "hours" ? String(s.every) : "4",
    at: localInput(s.kind === "once" ? s.at : now + 3_600_000),
    ...(s.kind === "hours" && typeof s.from === "number" ? { from: s.from } : {}),
    mode: a.mode, words, more: a.allow.filter((x) => !words.includes(x)).join("\n"),
    enabled: a.enabled, busy: false, error: null, ask: null,
  };
}

/** The draft as the agent takes it; an error sentence when a field is not right yet. */
export function draftInput(d: AutomationDraft, now = Date.now()): { input: AutomationInput } | { error: string } {
  const name = d.name.trim();
  if (!name) return { error: "Give it a name." };
  if (name.length > NAME_MAX) return { error: `The name is longer than ${NAME_MAX} characters.` };
  const cwd = d.cwd.trim();
  if (!cwd) return { error: "Pick the project folder it works in." };
  const prompt = d.prompt.trim();
  if (!prompt) return { error: "Say what it should do." };
  if (prompt.length > PROMPT_MAX) return { error: "The prompt is too long." };
  let schedule: AutomationSchedule;
  if (d.kind === "daily" || d.kind === "weekdays") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)) return { error: "Pick a time of day." };
    schedule = { kind: d.kind, time: d.time };
  } else if (d.kind === "hours") {
    const every = Number(d.every);
    if (!Number.isInteger(every) || every < 1 || every > 24) return { error: "Every 1 to 24 hours." };
    schedule = { kind: "hours", every, ...(d.from !== undefined ? { from: d.from } : {}) };
  } else {
    const at = parseLocalInput(d.at);
    if (!Number.isFinite(at)) return { error: "Pick a date and time." };
    if (at <= now && d.id === null) return { error: "That time has passed." };
    schedule = { kind: "once", at };
  }
  const allow = [...new Set([...d.words, ...d.more.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)])];
  if (allow.length > ALLOW_MAX) return { error: `At most ${ALLOW_MAX} entries may run without asking.` };
  return { input: { ...(d.id ? { id: d.id } : {}), name, cwd, prompt, schedule, mode: d.mode, allow, enabled: d.enabled } };
}

// A slow answer must not replace a newer list.
let loadSeq = 0;

export async function loadAutomations(): Promise<void> {
  const c = agentClient();
  if (!c) { automationsError.value = NOT_RUNNING; return; }
  const seq = ++loadSeq;
  try {
    const r = await c.request<AutomationsList>("_localcode/automations/list");
    if (seq !== loadSeq) return;
    automations.value = Array.isArray(r?.automations) ? r.automations : [];
    automationsClock.value = r?.clock !== false;
    automationsError.value = r?.error ?? null;
    automationsLoaded.value = true;
  } catch (e) {
    if (seq === loadSeq) automationsError.value = errText(e);
  }
}

/** Opens the page; with `fresh`, a new automation in the editor. */
export function openAutomations(fresh = false): void {
  page.value = "automations";
  if (fresh && !automationDraft.value?.busy) automationDraft.value = newDraft();
  void loadAutomations();
}

export function toggleAutomations(): void {
  if (page.value === "automations") page.value = "chat";
  else openAutomations();
}

export function editDraft(change: Partial<AutomationDraft>): void {
  const d = automationDraft.value;
  if (d) automationDraft.value = { ...d, error: null, ...change };
}

export function openDraft(a: AutomationView): void {
  automationDraft.value = automationDraft.value?.id === a.id ? null : draftOf(a);
}

export function closeDraft(): void {
  automationDraft.value = null;
}

export async function saveDraft(): Promise<boolean> {
  const d = automationDraft.value;
  if (!d || d.busy) return false;
  const checked = draftInput(d);
  if ("error" in checked) { editDraft({ error: checked.error }); return false; }
  const c = agentClient();
  if (!c) { editDraft({ error: NOT_RUNNING }); return false; }
  automationDraft.value = { ...d, busy: true, error: null };
  try {
    const r = await c.request<{ automation: AutomationView }>("_localcode/automations/save", checked.input);
    automations.value = upsert(automations.value, r.automation);
    automationDraft.value = null;
    showNote(d.id ? "Saved." : `${r.automation.name} added.`);
    return true;
  } catch (e) {
    const now = automationDraft.value;
    if (now) automationDraft.value = { ...now, busy: false, error: errText(e) };
    return false;
  }
}

const upsert = (list: AutomationView[], a: AutomationView) =>
  list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a];

/** Turns one on or off; resolves with an error sentence, or null. */
export async function setAutomationEnabled(id: string, enabled: boolean): Promise<string | null> {
  const c = agentClient();
  if (!c) return NOT_RUNNING;
  const was = automations.value;
  // The switch shows the new state at once; a refusal puts it back.
  automations.value = was.map((x) => (x.id === id ? { ...x, enabled } : x));
  try {
    const r = await c.request<{ automation: AutomationView }>("_localcode/automations/set", { id, enabled });
    automations.value = upsert(automations.value, r.automation);
    return null;
  } catch (e) {
    automations.value = was;
    return errText(e);
  }
}

/** Runs one now; resolves with an error sentence, or null. Its chat joins the list from the start notice. */
export async function runAutomationNow(id: string): Promise<string | null> {
  const c = agentClient();
  if (!c) return NOT_RUNNING;
  try {
    await c.request<{ chatId: string | null }>("_localcode/automations/run", { id });
    void loadAutomations();
    return null;
  } catch (e) {
    return errText(e);
  }
}

export async function deleteAutomation(id: string): Promise<void> {
  const c = agentClient();
  if (!c) { editDraft({ error: NOT_RUNNING }); return; }
  try {
    await c.request("_localcode/automations/delete", { id });
    automations.value = automations.value.filter((x) => x.id !== id);
    if (automationDraft.value?.id === id) automationDraft.value = null;
  } catch (e) {
    editDraft({ error: errText(e), ask: null });
  }
}

/** A run starts or ends (the agent's `_localcode/automations/run`). */
export function applyRunNotice(raw: unknown): void {
  const n = raw as AutomationRunNotice | null;
  if (!n || typeof n !== "object" || typeof n.automationId !== "string" || (n.state !== "start" && n.state !== "end")) return;
  const name = typeof n.name === "string" ? n.name.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim() : "An automation"; // eslint-disable-line no-control-regex
  if (n.state === "start") {
    const chat = n.chat as ChatSummary | undefined;
    // The chat goes into the list before its turn starts, so its steps land in it live.
    if (chat && typeof chat.id === "string" && typeof chat.title === "string") adoptChat({ ...chat, updatedAt: Date.now() });
    showNote(typeof n.missed === "number" ? `${name} ran late: LocalCode was closed at its time.` : `${name} started.`, 3000);
  } else {
    if (n.result === "failed" && typeof n.chatId === "string") notifyEvent({ kind: "failed", chatId: n.chatId });
    // Its title and time in the list follow.
    void refreshChats();
  }
  if (automationsLoaded.value || page.value === "automations") void loadAutomations();
}

onAgentNotification((method, params) => {
  if (method === "_localcode/automations/run") applyRunNotice(params);
  else if (method === "_localcode/automations/changed" && (automationsLoaded.value || page.value === "automations")) void loadAutomations();
});

const PAGE_KEY = "localcode.automations";
const DRAFT_KEY = "localcode.automationDraft";

/**
 * The page open when the page reloads (not when the app starts again) is open again, with the
 * automation that was in the editor: both live in sessionStorage.
 */
export function installAutomations(): () => void {
  let stops: Array<() => void> = [];
  const stopBoot = booted.subscribe((on) => {
    if (!on || stops.length) return;
    queueMicrotask(() => {
      if (stops.length) return;
      let was = false;
      let draft: AutomationDraft | null = null;
      try {
        was = sessionStorage.getItem(PAGE_KEY) === "1";
        const raw = sessionStorage.getItem(DRAFT_KEY);
        if (raw) draft = { ...newDraft(), ...JSON.parse(raw), busy: false, error: null, ask: null };
      } catch { /* the chat shows */ }
      if (draft && !automationDraft.peek()) automationDraft.value = draft;
      if (was && page.peek() === "chat") openAutomations();
      stops = [
        page.subscribe((p) => {
          try {
            if (p === "automations") sessionStorage.setItem(PAGE_KEY, "1");
            else if (p !== "settings") sessionStorage.removeItem(PAGE_KEY);
          } catch { /* a reload shows the chat */ }
        }),
        automationDraft.subscribe((d) => {
          try {
            if (d) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, busy: false, error: null, ask: null }));
            else sessionStorage.removeItem(DRAFT_KEY);
          } catch { /* the draft is not kept */ }
        }),
      ];
    });
  });
  return () => { stopBoot(); for (const s of stops) s(); };
}
