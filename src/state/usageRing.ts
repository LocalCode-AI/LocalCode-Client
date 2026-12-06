import { signal } from "@preact/signals";
import type { UsageDay, UsageReport } from "../acp/types";
import { agentClient, onAgentNotification } from "./app";
import { localZone } from "./usage";

/**
 * The ring by the composer: how much LocalCode wrote today, against your usual day, and a card with
 * today, the last 7 days and the last 30. Read from `_localcode/usage` (30 days, your time zone):
 * only what LocalCode counted on this computer. A local model has no limit, so "usual" stands in:
 * the median of the days you used it in the last 30.
 */

export interface Span { out: number; in: number | null; turns: number }
export interface RingView { today: Span; week: Span; month: Span; usual: number; fill: number }

export const ring = signal<RingView | null>(null);

const sum = (days: UsageDay[]): Span => days.reduce<Span>((s, d) => ({
  out: s.out + d.tokensOut,
  in: d.tokensIn === null ? s.in : (s.in ?? 0) + d.tokensIn,
  turns: s.turns + d.turns,
}), { out: 0, in: null, turns: 0 });

/** The days of a report as the ring sees them: the last one is today. */
export function ringOf(r: Pick<UsageReport, "days">): RingView {
  const days = [...r.days].sort((a, b) => a.day.localeCompare(b.day));
  const today = days.at(-1);
  const before = days.slice(0, -1).filter((d) => d.tokensOut > 0).map((d) => d.tokensOut).sort((a, b) => a - b);
  const mid = before.length / 2;
  // The median: the middle day, or the mean of the two middle ones.
  const usual = !before.length ? 0 : before.length % 2 ? before[Math.floor(mid)] : Math.round((before[mid - 1] + before[mid]) / 2);
  const t = today ? sum([today]) : { out: 0, in: null, turns: 0 };
  return {
    today: t,
    week: sum(days.slice(-7)),
    month: sum(days),
    usual,
    // Without a usual day yet, a day with any use shows a full ring.
    fill: usual ? t.out / usual : t.out > 0 ? 1 : 0,
  };
}

let asking = false;
export async function loadRing(): Promise<void> {
  const c = agentClient();
  if (!c || asking) return;
  asking = true;
  try {
    const zone = localZone();
    const r = await c.request<UsageReport>("_localcode/usage", zone ? { range: "30d", timeZone: zone } : { range: "30d" });
    ring.value = ringOf(r);
  } catch {
    /* the ring just keeps what it showed */
  } finally {
    asking = false;
  }
}

// A finished turn counts: read again a moment later, once the chat is saved.
let soon: ReturnType<typeof setTimeout> | null = null;
onAgentNotification((method) => {
  if (method !== "_localcode/turn" || !ring.peek()) return;
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => { soon = null; void loadRing(); }, 1500);
});
