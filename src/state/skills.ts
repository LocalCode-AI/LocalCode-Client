import { signal } from "@preact/signals";
import type { SettingsPayload, SkillDetail, SkillRow, SkillSaveParams, SkillScope, SkillsList } from "../acp/types";
import { agentClient, page, settings } from "./app";

/** The skills of the folder in `skillsCwd` (and the home folder), as the agent lists them. */
export const skills = signal<SkillRow[]>([]);
/** The folder whose answer `skills` holds; set only when that answer arrives. null: only the home folder's skills. */
export const skillsCwd = signal<string | null>(null);
/** Whether that folder is trusted, so its own skills load. */
export const skillsTrusted = signal(false);
/** False until the first list arrives. */
export const skillsLoaded = signal(false);
export const skillsError = signal<string | null>(null);
/** SKILL.md files the agent found but could not read. */
export const skillsSkipped = signal<{ path: string; reason: string }[]>([]);

/** What the editor asks before it acts: deleting, or dropping changes to open something else (`null` closes). */
export type SkillAsk = { kind: "delete" } | { kind: "discard"; next: SkillRow | "new" | null };

/** The fields a draft started with, to tell whether it changed. */
type DraftFields = Pick<SkillDraft, "name" | "description" | "body" | "scope">;

/** The skill open in the editor. Kept here, so leaving the page keeps an unsaved draft. */
export interface SkillDraft {
  isNew: boolean;
  name: string;
  description: string;
  body: string;
  scope: SkillScope;
  /** The SKILL.md file; null until a new skill is saved. */
  path: string | null;
  /** Read-only when false: a skill from an `.agents` folder or one too large to edit here. */
  editable: boolean;
  truncated: boolean;
  /** The folder the skill was opened for, so saving goes to the same place. */
  cwd: string | null;
  error: string | null;
  busy: boolean;
  base: DraftFields;
  ask: SkillAsk | null;
}

export const skillDraft = signal<SkillDraft | null>(null);
/**
 * Where the page should put focus next: the open editor's Delete button, a row by name,
 * the next row after one, or the New skill button. The page takes it and clears it.
 */
export type SkillFocus = { to: "delete" } | { to: "row"; name: string } | { to: "after"; name: string } | { to: "new" };
export const skillFocus = signal<SkillFocus | null>(null);

const NOT_RUNNING = "The agent is not running.";
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const cwdParam = (cwd: string | null | undefined) => (cwd ? { cwd } : {});
const fields = (d: DraftFields): DraftFields => ({ name: d.name, description: d.description, body: d.body, scope: d.scope });

export function groupSkills(rows: SkillRow[]): { user: SkillRow[]; project: SkillRow[] } {
  return { user: rows.filter((r) => r.scope === "user"), project: rows.filter((r) => r.scope === "project") };
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** The folder or one above it is in the list, the way the agent decides it. */
export function isTrustedFolder(cwd: string, trusted: string[]): boolean {
  const c = norm(cwd);
  return trusted.some((t) => { const n = norm(t); return c === n || c.startsWith(`${n}/`); });
}

/** True when the editable fields differ from what the draft started with. Read-only drafts never change. */
export function draftChanged(d: SkillDraft): boolean {
  if (!d.editable) return false;
  const b = d.base;
  return d.name !== b.name || d.description !== b.description || d.body !== b.body || d.scope !== b.scope;
}

/** Why a skill opens read-only, as the line above its instructions. */
export function readOnlyLine(d: SkillDraft): string {
  if (d.truncated) return "This skill is too large to edit here. Edit SKILL.md directly.";
  const parts = (d.path ?? "").split(/[\\/]+/);
  if (parts.includes(".localcode") && parts.at(-2) !== d.name) {
    return "The folder name differs from the skill name. Rename the folder to edit it here.";
  }
  return "Managed outside LocalCode.";
}

// The folder last asked for; `skillsCwd` only follows once its answer is in.
let requested: string | null = null;
// A slow answer for a folder that is no longer shown must not replace the newer list.
let loadSeq = 0;

/** Lists the skills for `cwd` (the open chat's folder) and asks for the trusted folders again, since a permission answer may have added one. */
export async function loadSkills(cwd?: string): Promise<void> {
  const c = agentClient();
  const folder = cwd ?? null;
  requested = folder;
  // An open skill belongs to the folder it was opened for; a new one simply moves along.
  const d = skillDraft.value;
  if (d && d.cwd !== folder) skillDraft.value = d.isNew ? { ...d, cwd: folder } : null;
  if (!c) { skillsError.value = NOT_RUNNING; return; }
  const seq = ++loadSeq;
  try {
    const [list, st] = await Promise.all([
      c.request<SkillsList>("_localcode/skills/list", cwdParam(folder)),
      c.request<SettingsPayload>("_localcode/settings/get").catch(() => null),
    ]);
    if (seq !== loadSeq) return;
    if (st) settings.value = st;
    const rows = list.skills.map((r) => ({ ...r, editable: r.editable === true, warnings: r.warnings ?? [] }));
    skills.value = rows;
    skillsSkipped.value = list.skipped ?? [];
    const known = settings.value?.settings.find((x) => x.id === "trusted")?.list;
    // An older agent does not send the folders; project rows then show the folder is trusted.
    skillsTrusted.value = folder !== null && (known ? isTrustedFolder(folder, known) : rows.some((r) => r.scope === "project"));
    skillsCwd.value = folder;
    skillsLoaded.value = true;
    skillsError.value = null;
    // Without trust there is no project folder to keep a new skill in.
    const nd = skillDraft.value;
    if (nd?.isNew && nd.scope === "project" && !skillsTrusted.value) skillDraft.value = { ...nd, scope: "user" };
  } catch (e) {
    if (seq === loadSeq) skillsError.value = errText(e);
  }
}

const setRow = (name: string, enabled: boolean) => {
  skills.value = skills.value.map((r) => (r.name === name ? { ...r, enabled } : r));
};

/** Shown switched at once; the agent's refusal switches it back and comes back as the message. */
export async function toggleSkill(name: string, on: boolean): Promise<string | null> {
  const c = agentClient();
  if (!c) return NOT_RUNNING;
  setRow(name, on);
  try {
    await c.request("_localcode/skills/set", { name, enabled: on });
    return null;
  } catch (e) {
    setRow(name, !on);
    return errText(e);
  }
}

export function newDraft(scope: SkillScope = "user"): SkillDraft {
  const f: DraftFields = { name: "", description: "", body: "", scope };
  return { isNew: true, ...f, path: null, editable: true, truncated: false, cwd: requested, error: null, busy: false, base: f, ask: null };
}

/** A changed draft asks first; true when it did, so the caller stops there. */
function askBeforeLeaving(next: SkillRow | "new" | null): boolean {
  const d = skillDraft.value;
  if (!d || !draftChanged(d)) return false;
  skillDraft.value = { ...d, ask: { kind: "discard", next } };
  return true;
}

/** Opens the Skills page; with `fresh`, the editor for a new skill too. */
export function openSkills(fresh = false): void {
  page.value = "skills";
  if (!fresh || skillDraft.value?.isNew || askBeforeLeaving("new")) return;
  skillDraft.value = newDraft();
}

// Clicking one row and then another: only the last one opens.
let openSeq = 0;

/** Loads a skill's instructions into the editor; a changed draft asks first. */
export async function openSkill(row: SkillRow): Promise<string | null> {
  if (askBeforeLeaving(row)) return null;
  return loadSkill(row);
}

async function loadSkill(row: SkillRow): Promise<string | null> {
  const c = agentClient();
  if (!c) return NOT_RUNNING;
  const seq = ++openSeq;
  try {
    const d = await c.request<SkillDetail>("_localcode/skills/get", { name: row.name, ...cwdParam(requested) });
    if (seq !== openSeq) return null;
    const f: DraftFields = { name: d.name, description: d.description, body: d.body, scope: d.scope };
    skillDraft.value = {
      isNew: false, ...f, path: d.path,
      editable: d.editable === true && d.truncated !== true, truncated: d.truncated === true,
      cwd: requested, error: null, busy: false, base: f, ask: null,
    };
    return null;
  } catch (e) {
    return seq === openSeq ? errText(e) : null;
  }
}

/** Closes the editor; a changed draft asks first (the row's own head). */
export function closeSkillAsking(): void {
  if (!askBeforeLeaving(null)) closeSkill();
}

export function closeSkill(): void {
  openSeq++;
  skillDraft.value = null;
}

/** "Discard": drops the changes and opens what was asked for. */
export async function discardDraft(): Promise<string | null> {
  const ask = skillDraft.value?.ask;
  if (ask?.kind !== "discard") return null;
  closeSkill();
  if (ask.next === "new") { skillDraft.value = newDraft(); return null; }
  return ask.next ? loadSkill(ask.next) : null;
}

/** Asks whether to delete the open skill. */
export function askDelete(): void {
  const d = skillDraft.value;
  if (d && !d.isNew) skillDraft.value = { ...d, ask: { kind: "delete" } };
}

/** "Cancel" on the delete question, or "Keep editing": the question goes, the draft stays. */
export function dropAsk(): void {
  const d = skillDraft.value;
  if (!d?.ask) return;
  skillDraft.value = { ...d, ask: null };
  if (d.ask.kind === "delete") skillFocus.value = { to: "delete" };
}

/**
 * Escape on the Skills page closes the nearest thing: a question, then an unchanged or read-only
 * editor (focus back on its row). A changed draft stays: in a field Escape only leaves the field
 * ("blur"); elsewhere it is not handled, so the page closes and the draft waits for the next visit.
 */
export function escapeSkills(inField: boolean): "handled" | "blur" | false {
  const d = skillDraft.value;
  if (!d) return false;
  if (d.ask) { dropAsk(); return "handled"; }
  if (!draftChanged(d)) {
    closeSkill();
    skillFocus.value = d.isNew ? { to: "new" } : { to: "row", name: d.name };
    return "handled";
  }
  return inField ? "blur" : false;
}

/** Changes the open draft (typing). */
export function editDraft(patch: Partial<SkillDraft>): void {
  const d = skillDraft.value;
  if (d) skillDraft.value = { ...d, ...patch };
}

const settle = (error: string | null) => {
  const d = skillDraft.value;
  if (d) skillDraft.value = { ...d, busy: false, error };
};

/** Writes the draft through the agent. The agent's refusal is a sentence for the user and lands on the draft. */
export async function saveSkill(draft: SkillDraft): Promise<boolean> {
  const c = agentClient();
  if (!c) { settle(NOT_RUNNING); return false; }
  skillDraft.value = { ...draft, busy: true, error: null };
  const params: SkillSaveParams = {
    name: draft.name.trim(), description: draft.description, body: draft.body, scope: draft.scope,
    ...cwdParam(draft.cwd), overwrite: !draft.isNew,
  };
  try {
    await c.request<{ path: string }>("_localcode/skills/save", params);
  } catch (e) {
    settle(errText(e));
    return false;
  }
  skillDraft.value = null;
  await loadSkills(requested ?? undefined);
  return true;
}

/** Deletes a skill; once it is gone, focus goes to the row after it (or New skill). */
export async function deleteSkill(name: string, scope: SkillScope): Promise<boolean> {
  const c = agentClient();
  if (!c) { settle(NOT_RUNNING); return false; }
  const open = skillDraft.value?.name === name && !skillDraft.value.isNew;
  if (open) skillDraft.value = { ...skillDraft.value!, busy: true, error: null, ask: null };
  try {
    await c.request("_localcode/skills/delete", { name, scope, ...cwdParam(skillDraft.value?.cwd ?? requested) });
  } catch (e) {
    if (open) settle(errText(e));
    return false;
  }
  // The page reads the rows' order before the reload drops this one.
  skillFocus.value = { to: "after", name };
  if (open) skillDraft.value = null;
  await loadSkills(requested ?? undefined);
  return true;
}
