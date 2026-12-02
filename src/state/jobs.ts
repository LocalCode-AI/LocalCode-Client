import { effect, signal } from "@preact/signals";
import type { JobOutput, JobView } from "../acp/types";
import { agentClient, agentStatus, onAgentNotification } from "./app";

/**
 * Commands the agent left running in the background (a dev server, a watcher): the agent starts
 * one with run_shell and "background", and it keeps going after its step. Each belongs to the chat
 * that started it and ends with that chat or the agent. The agent says when a chat's list changes
 * (`_localcode/jobs/changed`); the newest output is read while someone looks at it.
 */

/** Each chat's background commands, oldest first, as the agent last said. */
export const chatJobs = signal<ReadonlyMap<string, JobView[]>>(new Map());
/** Finished commands put away by hand, as "chat id:job id"; the agent keeps them a while longer. */
export const dismissedJobs = signal<ReadonlySet<string>>(new Set());

/** How often an open command's output is read again while it runs. */
export const OUTPUT_POLL_MS = 1000;

const key = (chatId: string, jobId: string) => `${chatId}:${jobId}`;
const isJob = (j: unknown): j is JobView => {
  const v = j as JobView | null;
  return !!v && typeof v.id === "string" && typeof v.command === "string" && typeof v.startedAt === "number"
    && (v.state === "running" || v.state === "exited" || v.state === "stopped");
};

function setJobs(chatId: string, list: JobView[]): void {
  chatJobs.value = new Map(chatJobs.value).set(chatId, list);
}

/** The commands a chat shows: all of its running ones and the finished ones not put away. */
export function visibleJobs(chatId: string, all = chatJobs.value, dismissed = dismissedJobs.value): JobView[] {
  return (all.get(chatId) ?? []).filter((j) => j.state === "running" || !dismissed.has(key(chatId, j.id)));
}

/** Asks the agent for a chat's commands; an older agent has none to tell of. */
export async function loadJobs(chatId: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const list = await c.request<unknown>("_localcode/jobs/list", { sessionId: chatId });
    setJobs(chatId, Array.isArray(list) ? list.filter(isJob) : []);
  } catch {
    setJobs(chatId, []);
  }
}

/** Stops a command and what it started; the chat's list follows the agent's word. */
export async function stopJob(chatId: string, jobId: string): Promise<void> {
  const c = agentClient();
  if (!c) return;
  try {
    const job = await c.request<unknown>("_localcode/jobs/stop", { sessionId: chatId, id: jobId });
    if (isJob(job)) setJobs(chatId, (chatJobs.value.get(chatId) ?? []).map((j) => (j.id === job.id ? job : j)));
  } catch {
    // Gone already (the chat or the agent ended it): the list as it is now says so.
    await loadJobs(chatId);
  }
}

/** The newest output of a command and its state now; null when the agent cannot say. */
export async function jobOutput(chatId: string, jobId: string): Promise<JobOutput | null> {
  const c = agentClient();
  if (!c) return null;
  try {
    const r = await c.request<JobOutput>("_localcode/jobs/output", { sessionId: chatId, id: jobId });
    return r && isJob(r.job) && typeof r.output === "string" ? r : null;
  } catch {
    return null;
  }
}

/** Puts a finished command away; a running one stays until it is stopped. */
export function dismissJob(chatId: string, jobId: string): void {
  const next = new Set(dismissedJobs.value);
  next.add(key(chatId, jobId));
  dismissedJobs.value = next;
}

/** The notification's list replaces the chat's; anything that is not a list of commands is ignored. */
export function applyJobsChanged(params: unknown): void {
  const p = params as { sessionId?: unknown; jobs?: unknown } | null;
  if (typeof p?.sessionId !== "string" || !Array.isArray(p.jobs)) return;
  setJobs(p.sessionId, p.jobs.filter(isJob));
}

onAgentNotification((method, params) => {
  if (method === "_localcode/jobs/changed") applyJobsChanged(params);
});

// A stopped agent took its commands along, and the next one counts its ids from 1 again.
effect(() => {
  if (agentStatus.value.running) return;
  if (chatJobs.peek().size) chatJobs.value = new Map();
  if (dismissedJobs.peek().size) dismissedJobs.value = new Set();
});
