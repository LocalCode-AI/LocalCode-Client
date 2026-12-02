import { signal } from "@preact/signals";
import type { ToolKind, UsageRange, UsageReport } from "../acp/types";
import { agentClient, booted, onAgentNotification, page } from "./app";

// The Usage page: what LocalCode counted on this computer (`_localcode/usage`), read from the
// files the agent keeps anyway. Nothing here reaches the network; nothing is sent but the range.

export const USAGE_RANGES: readonly UsageRange[] = ["today", "7d", "30d"];
export const RANGE_LABEL: Record<UsageRange, string> = { today: "Today", "7d": "7 days", "30d": "30 days" };

export const usageRange = signal<UsageRange>("7d");
export const usageReport = signal<UsageReport | null>(null);
/** A sentence saying why there are no numbers; null when there are. */
export const usageError = signal<string | null>(null);
/** A newer report is on its way: the one shown stays, a little quieter, until it comes. */
export const usageLoading = signal(false);

export const NO_USAGE = "This agent version cannot count usage. Update LocalCode.";
const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const tooOld = (e: unknown) => /method not found|unknown method/i.test(errText(e));

const isRange = (x: unknown): x is UsageRange => typeof x === "string" && (USAGE_RANGES as readonly string[]).includes(x);

/** The zone the days are counted in: this computer's, the one the agent runs in too. */
export function localZone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

let asked = 0;

/** Asks the agent for `range`; only the newest answer counts. */
export async function loadUsage(range: UsageRange = usageRange.peek()): Promise<void> {
  const c = agentClient();
  if (!c) { usageError.value = "The agent is not running."; return; }
  const ask = ++asked;
  usageLoading.value = true;
  try {
    const zone = localZone();
    const r = await c.request<UsageReport>("_localcode/usage", zone ? { range, timeZone: zone } : { range });
    if (ask !== asked) return;
    usageReport.value = r;
    usageError.value = null;
  } catch (e) {
    if (ask !== asked) return;
    usageError.value = tooOld(e) ? NO_USAGE : errText(e);
  } finally {
    if (ask === asked) usageLoading.value = false;
  }
}

export function setUsageRange(r: UsageRange): void {
  if (!isRange(r) || r === usageRange.peek()) return;
  usageRange.value = r;
  void loadUsage(r);
}

export function openUsage(): void {
  page.value = "usage";
  void loadUsage();
}

export function toggleUsage(): void {
  if (page.value === "usage") page.value = "chat";
  else openUsage();
}

// A turn that ends while the page is open shows in its numbers.
onAgentNotification((method, params) => {
  if (method !== "_localcode/turn" || page.peek() !== "usage") return;
  if ((params as { state?: string } | null)?.state === "end") void loadUsage();
});

const PAGE_KEY = "localcode.usage";
const RANGE_KEY = "localcode.usageRange";

/**
 * The page and its range, open when the page reloads (not when the app starts again), are open
 * again: both live in sessionStorage, read once the first connection is done.
 */
export function installUsage(): () => void {
  let stops: Array<() => void> = [];
  const stopBoot = booted.subscribe((on) => {
    if (!on || stops.length) return;
    // A microtask later: the chat that was open has come back by then and set the page to it.
    queueMicrotask(() => {
      if (stops.length) return;
      let was = false;
      try {
        was = sessionStorage.getItem(PAGE_KEY) === "1";
        const r = sessionStorage.getItem(RANGE_KEY);
        if (isRange(r)) usageRange.value = r;
      } catch { /* the chat shows */ }
      if (was && page.peek() === "chat") openUsage();
      stops = [
        page.subscribe((p) => {
          try {
            if (p === "usage") sessionStorage.setItem(PAGE_KEY, "1");
            else if (p !== "settings") sessionStorage.removeItem(PAGE_KEY);
          } catch { /* a reload shows the chat */ }
        }),
        usageRange.subscribe((r) => {
          try { sessionStorage.setItem(RANGE_KEY, r); } catch { /* the range starts at 7 days */ }
        }),
      ];
    });
  });
  return () => { stopBoot(); for (const s of stops) s(); };
}

// ── Numbers for the charts ────────────────────────────────────────────────────

/** 950, 1.2k, 48k, 1.2M: the way the composer counts tokens. */
export function compact(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, "")}M`;
}

/** 820ms, 48s, 6m 12s, 3h 12m. */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

export function speed(tps: number): string {
  return `${tps >= 10 ? Math.round(tps) : tps.toFixed(1)} tok/s`;
}

/**
 * The top of a value axis: the smallest clean number (1, 2 or 5 times a power of ten) at or above
 * `max`, so the ticks at a half and the top read as round numbers too.
 */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (key: string) => key.split("-").map(Number) as [number, number, number];
const weekday = (key: string) => { const [y, m, d] = parts(key); return WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]; };

/** "Thu 26 Nov" for 2026-11-26 (a calendar day, read the same in any zone). */
export function dayLabel(key: string): string {
  const [, m, d] = parts(key);
  return `${weekday(key)} ${d} ${MONTH[m - 1]}`;
}

/**
 * The label under a day's column: the weekday for a week; for a month the date, on every 7th day
 * counted back from today (so today always has one), the rest none.
 */
export function axisLabel(key: string, index: number, count: number): string {
  if (count <= 7) return weekday(key);
  if ((count - 1 - index) % 7 !== 0) return "";
  const [, m, d] = parts(key);
  return `${d} ${MONTH[m - 1]}`;
}

export const KIND_LABEL: Record<ToolKind, string> = {
  read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", think: "Plan", fetch: "Fetch", other: "Other",
};

/** Nothing at all in the range: no turn, no tool step, no chat with another agent. */
export function isEmpty(r: UsageReport): boolean {
  return r.totals.turns === 0 && r.tools.length === 0 && r.agents.length === 0;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where the numbers come from and what they leave out, one sentence each. */
export function usageNotes(r: UsageReport): string[] {
  const notes = ["Counted on this computer from your saved chats and sessions. Nothing leaves it."];
  if (r.undated) notes.push(`${plural(r.undated, "earlier turn")} ${r.undated === 1 ? "is" : "are"} dated by ${r.undated === 1 ? "its" : "their"} chat's last change.`);
  if (r.models.some((m) => m.model === null)) notes.push("Turns from before LocalCode recorded the model show as not recorded.");
  if (r.agents.length) notes.push("Chats with other agents count their own tokens; they are not in these numbers.");
  return notes;
}
