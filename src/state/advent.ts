import { signal } from "@preact/signals";
import type { ChatSummary, SkillSaveParams } from "../acp/types";
import type { InstallGift, SkillGift, ThemeGift } from "../ui/advent/gifts";
import type { YearStats } from "../ui/advent/art";
import { agentClient, chats, page } from "./app";
import { automationDraft, newDraft, openAutomations } from "./automations";
import { loadSkills } from "./skills";
import { customChoice, importTheme, setTheme } from "./theme";
import { customThemes } from "./customThemes";

/**
 * The advent calendar: 24 doors in December 2026, one more each day at midnight, your time. Which
 * doors you opened is kept here (localStorage), nothing else; what a door installs goes through
 * the agent (skills, settings) or into your own themes.
 */

export const ADVENT_YEAR = 2026;
const SEEN = "localcode.advent.opened";

const read = (): number[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN) ?? "[]");
    return Array.isArray(v) ? v.filter((n) => Number.isInteger(n) && n >= 1 && n <= 24) : [];
  } catch { return []; }
};

export const openedDoors = signal<number[]>(read());

/** Doors you can open on this date: by midnight local time, all of them after Christmas. */
export function doorsOpen(now = new Date()): number {
  if (now.getFullYear() > ADVENT_YEAR) return 24;
  if (now.getFullYear() < ADVENT_YEAR || now.getMonth() < 11) return 0;
  return Math.min(24, now.getDate());
}

/** Today's door, while there is one. */
export function todaysDoor(now = new Date()): number {
  return now.getFullYear() === ADVENT_YEAR && now.getMonth() === 11 && now.getDate() <= 24 ? now.getDate() : 0;
}

/** The calendar is in the sidebar from December 1 until Epiphany, as long as the winter theme comes by itself. */
export function adventSeason(now = new Date()): boolean {
  return (now.getFullYear() === ADVENT_YEAR && now.getMonth() === 11) || (now.getFullYear() === ADVENT_YEAR + 1 && now.getMonth() === 0 && now.getDate() <= 6);
}

/** Whether today's door still waits: the sidebar's candle then glows. */
export function doorWaiting(now = new Date()): boolean {
  const d = todaysDoor(now);
  return d > 0 && !openedDoors.value.includes(d);
}

export function rememberDoor(day: number): void {
  if (openedDoors.value.includes(day)) return;
  openedDoors.value = [...openedDoors.value, day];
  try { localStorage.setItem(SEEN, JSON.stringify(openedDoors.value)); } catch { /* private mode: kept until the app closes */ }
}

export function toggleAdvent(): void {
  page.value = page.value === "advent" ? "chat" : "advent";
}

export function untilMidnight(now = new Date()): string {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const s = Math.max(0, Math.floor((next.getTime() - now.getTime()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const NOT_RUNNING = "The agent is not running. Start it again from the banner at the top.";

export type Outcome = { ok: true; text: string } | { ok: false; text: string };

/** Adds a skill to yours (~/.localcode/skills); one of that name already there stays as it is. */
export async function addSkill(s: SkillGift): Promise<Outcome> {
  const c = agentClient();
  if (!c) return { ok: false, text: NOT_RUNNING };
  const params: SkillSaveParams = { name: s.name, description: s.description, body: s.body, scope: "user", overwrite: false };
  try {
    await c.request("_localcode/skills/save", params);
  } catch (e) {
    const t = errText(e);
    return /exist/i.test(t) ? { ok: true, text: `You have a skill called ${s.name} already. Skills shows it.` } : { ok: false, text: t };
  }
  void loadSkills();
  return { ok: true, text: `Added. Ask for it in a chat, or type /${s.name}.` };
}

export async function addSkills(list: SkillGift[]): Promise<Outcome> {
  let added = 0;
  for (const s of list) {
    const r = await addSkill(s);
    if (!r.ok) return r;
    if (r.text.startsWith("Added")) added++;
  }
  return { ok: true, text: added ? `Added ${added} skill${added === 1 ? "" : "s"}.` : "You have all of them already." };
}

/** Adds a theme to yours and puts it on. */
export function addTheme(t: ThemeGift): Outcome {
  // Taken before: put that one on again instead of a second copy.
  const had = customThemes.value.find((x) => x.name === t.name);
  if (had) { setTheme(customChoice(had.id)); return { ok: true, text: `${t.name} is on. Settings, Appearance switches back.` }; }
  const r = importTheme(t.text);
  return typeof r === "string" ? { ok: false, text: r } : { ok: true, text: `${t.name} is on. Settings, Appearance switches back.` };
}

export async function install(gift: InstallGift, extra: { from?: string; dbPath?: string } = {}): Promise<Outcome> {
  const c = agentClient();
  if (!c) return { ok: false, text: NOT_RUNNING };
  try {
    const r = await c.request<{ done: string }>("_localcode/advent/install", { gift, confirmed: true, ...extra });
    return { ok: true, text: r.done };
  } catch (e) {
    return { ok: false, text: errText(e) };
  }
}

/** Opens Automations with the gift filled in; you pick the folder and save. */
export function setUpAutomation(a: { name: string; prompt: string; time: string; allow: string }): void {
  openAutomations();
  automationDraft.value = { ...newDraft(), name: a.name, prompt: a.prompt, kind: "weekdays", time: a.time, more: a.allow };
}

/** The folders you worked in with LocalCode: where your year in code is read from. */
export function workFolders(list: ChatSummary[] = chats.value): string[] {
  const out = new Set<string>();
  for (const c of list) {
    if (c.worktree?.project) out.add(c.worktree.project);
    else if (c.cwd) out.add(c.cwd);
  }
  return [...out];
}

export const year = signal<{ loading: boolean; stats: YearStats | null; error: string | null }>({ loading: false, stats: null, error: null });

export async function loadYear(): Promise<void> {
  const c = agentClient();
  if (!c) { year.value = { loading: false, stats: null, error: NOT_RUNNING }; return; }
  year.value = { ...year.value, loading: true, error: null };
  try {
    const stats = await c.request<YearStats>("_localcode/advent/year", { folders: workFolders(), year: ADVENT_YEAR });
    year.value = { loading: false, stats, error: null };
  } catch (e) {
    year.value = { loading: false, stats: null, error: errText(e) };
  }
}
