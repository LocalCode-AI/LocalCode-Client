import { effect, signal } from "@preact/signals";
import type { GoalBudget, GoalPhase, GoalStatus, GoalView } from "../acp/types";
import { agentClient, agentStatus, onAgentNotification } from "./app";

/**
 * A chat's goal (`/goal` in the agent): one lasting aim the agent works toward over many turns.
 * After each turn a short check asks the model whether it is reached; if not, the next turn starts
 * on its own, until it is met, its budget is used up, or you step in. Only the agent runs it: it
 * says what the goal is whenever that changes (`_localcode/goal`), and this module only shows and
 * asks (set, edit, pause, resume, clear).
 */

/** Each chat's goal, as the agent last said. */
export const chatGoals = signal<ReadonlyMap<string, GoalView>>(new Map());

const STATUSES: readonly GoalStatus[] = ["active", "paused", "met", "exhausted"];
const PHASES: readonly GoalPhase[] = ["working", "checking", "waiting", "idle"];
/** The agent keeps a goal to 2000 characters and its notes to 200; more is not drawn. */
const MAX_TEXT = 2000;
const MAX_NOTE = 300;

const count = (v: unknown, max = Number.MAX_SAFE_INTEGER) =>
  (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : 0);
/** One line of plain text: control characters out, white space folded, capped. */
const line = (v: unknown, max: number) =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A goal as another program sent it, made safe to draw: known states, plain text, sane numbers. Null when it is none. */
export function cleanGoal(raw: unknown): GoalView | null {
  const g = raw as Record<string, unknown> | null;
  if (!g || typeof g !== "object") return null;
  const text = line(g.text, MAX_TEXT);
  if (!text || !STATUSES.includes(g.status as GoalStatus)) return null;
  const b = (g.budget ?? {}) as Record<string, unknown>;
  const u = (g.used ?? {}) as Record<string, unknown>;
  const steps = count(b.steps, 1000) || 1;
  const budget: GoalBudget = { steps, ...(count(b.ms) ? { ms: count(b.ms) } : {}), ...(count(b.tokens) ? { tokens: count(b.tokens) } : {}) };
  const note = line(g.note, MAX_NOTE);
  const check = line(g.check, MAX_NOTE);
  return {
    text, status: g.status as GoalStatus, phase: PHASES.includes(g.phase as GoalPhase) ? (g.phase as GoalPhase) : "idle",
    budget, used: { steps: count(u.steps), ms: count(u.ms), tokens: count(u.tokens) },
    ...(note ? { note } : {}), ...(check ? { check } : {}), updatedAt: count(g.updatedAt),
  };
}

function setGoal(chatId: string, g: GoalView | null): void {
  const next = new Map(chatGoals.value);
  if (g) next.set(chatId, g);
  else next.delete(chatId);
  chatGoals.value = next;
}

/** The notification (or a request's answer) replaces the chat's goal; null clears it, anything malformed is ignored. */
export function applyGoal(params: unknown): void {
  const p = params as { sessionId?: unknown; goal?: unknown } | null;
  if (!p || typeof p.sessionId !== "string" || !("goal" in p)) return;
  if (p.goal === null) return setGoal(p.sessionId, null);
  const g = cleanGoal(p.goal);
  if (g) setGoal(p.sessionId, g);
}

onAgentNotification((method, params) => {
  if (method === "_localcode/goal") applyGoal(params);
});

// A stopped agent stopped its goals with it; they come back (paused) when a chat opens again.
effect(() => {
  if (agentStatus.value.running) return;
  if (chatGoals.peek().size) chatGoals.value = new Map();
});

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** Asks the agent for a chat's goal; an older agent has none to tell of. */
export async function loadGoal(chatId: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    applyGoal({ sessionId: chatId, ...(await c.request<object>("_localcode/goal/get", { sessionId: chatId })) });
  } catch {
    // An agent without goals, or a chat it does not know: nothing to show.
  }
}

/** Runs a goal request; its answer is the goal as it is now. Null when it worked, else why not. */
async function ask(method: string, params: Record<string, unknown>): Promise<string | null> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    applyGoal({ sessionId: params.sessionId, ...(await c.request<object>(method, params)) });
    return null;
  } catch (e) {
    return errText(e);
  }
}

/** A new goal for the chat: it starts now when nothing runs, else after the running turn. */
export const startGoal = (chatId: string, text: string, budget?: Partial<GoalBudget>) =>
  ask("_localcode/goal/set", { sessionId: chatId, text, ...(budget ? { budget } : {}) });
/** New words or a new budget for the goal; what it used so far stays. */
export const editGoal = (chatId: string, change: { text?: string; budget?: GoalBudget }) =>
  ask("_localcode/goal/edit", { sessionId: chatId, ...change });
/** Stops after the running step. */
export const pauseGoal = (chatId: string) => ask("_localcode/goal/pause", { sessionId: chatId });
/** Goes on: the next step starts when nothing runs. */
export const resumeGoal = (chatId: string) => ask("_localcode/goal/resume", { sessionId: chatId });
export const clearGoal = (chatId: string) => ask("_localcode/goal/clear", { sessionId: chatId });

/** How far the goal has come against its budget, 0 to 1: the part of it that is most used. */
export function goalProgress(g: GoalView): number {
  const parts = [g.used.steps / g.budget.steps];
  if (g.budget.ms) parts.push(g.used.ms / g.budget.ms);
  if (g.budget.tokens) parts.push(g.used.tokens / g.budget.tokens);
  if (g.status === "met") return 1;
  return Math.max(0, Math.min(1, Math.max(...parts)));
}

/** "45s", "12m", "1h 05m". */
export function shortTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "950", "12k", "1.2M". */
export function shortTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** "Step 3 of 20 · 4m of 30m · 12k of 200k tokens": while a step runs, the step it is on. */
export function goalBudgetText(g: GoalView): string {
  const running = g.status === "active" && (g.phase === "working" || g.phase === "waiting");
  const parts = [`Step ${Math.min(g.used.steps + (running ? 1 : 0), g.budget.steps)} of ${g.budget.steps}`];
  if (g.budget.ms) parts.push(`${shortTime(g.used.ms)} of ${shortTime(g.budget.ms)}`);
  if (g.budget.tokens) parts.push(`${shortTokens(g.used.tokens)} of ${shortTokens(g.budget.tokens)} tokens`);
  return parts.join(" · ");
}

/** One or two words for where the goal stands. */
export function goalStateText(g: GoalView): string {
  if (g.status === "met") return "Met";
  if (g.status === "exhausted") return "Budget used up";
  if (g.status === "paused") return "Paused";
  if (g.phase === "waiting") return "Waits for you";
  if (g.phase === "checking") return "Checking";
  return "Working";
}

/** The knot's meaning: blue works, brass waits on you, green is met, faint has stopped. */
export function goalTone(g: GoalView): "run" | "wait" | "done" | "stop" {
  if (g.status === "met") return "done";
  if (g.status === "exhausted") return "stop";
  if (g.status === "paused" || g.phase === "waiting") return "wait";
  return "run";
}
