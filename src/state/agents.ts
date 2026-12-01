import { computed, effect, signal } from "@preact/signals";
import type { AgentInfo, AgentRead, AgentState, AgentsList } from "../acp/types";
import { agentClient, agentStatus, onAgentNotification, settings } from "./app";

// The other agents on this computer's hub: LocalCode sessions of other processes and foreign agents
// (claude, codex, ...). The agent sends `_localcode/agents/changed` whenever one comes, goes or
// changes state; the list is then asked for again.

/** Every agent on the hub, as the agent last listed them. */
export const agentList = signal<AgentInfo[]>([]);
/** This app's chats on the hub: session id to agent id. */
export const selfAgents = signal<Record<string, string>>({});
/** The agent whose panel is open (last answer and a message field); null when none is. */
export const agentPanel = signal<string | null>(null);

/** The `hub` setting is on. An agent too old to have the setting has no hub either. */
export const hubOn = computed(() => settings.value?.settings.find((s) => s.id === "hub")?.on === true);

const live = computed(() => agentStatus.value.running && hubOn.value);

export interface AgentRow {
  agent: AgentInfo;
  /** A foreign agent's kind ("claude", "codex", ...); null for a LocalCode session. */
  kind: string | null;
}

const FOREIGN_KINDS = ["claude", "codex", "gemini", "opencode"];

/** A foreign agent's name is its kind, or "claude 2" and so on; anything else is just an agent. */
function kindOf(a: AgentInfo): string | null {
  if (a.kind !== "foreign") return null;
  const first = a.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return FOREIGN_KINDS.includes(first) ? first : "agent";
}

const byName = (x: AgentInfo, y: AgentInfo) => x.name.localeCompare(y.name, undefined, { sensitivity: "base" }) || x.id.localeCompare(y.id);

/**
 * The agents the sidebar lists: not this app's own chats (the chat list has those), LocalCode
 * sessions first, then the foreign agents, each by name.
 */
export function groupAgents(list: AgentInfo[], self: Record<string, string>): AgentRow[] {
  const own = new Set(Object.values(self));
  const others = list.filter((a) => !own.has(a.id));
  return [
    ...others.filter((a) => a.kind === "localcode").sort(byName),
    ...others.filter((a) => a.kind !== "localcode").sort(byName),
  ].map((agent) => ({ agent, kind: kindOf(agent) }));
}

export const agentRows = computed(() => (hubOn.value ? groupAgents(agentList.value, selfAgents.value) : []));

const AGENT_FIELDS = ["id", "name", "kind", "cwd", "state"] as const;
const sameAgents = (a: AgentInfo[], b: AgentInfo[]) =>
  a.length === b.length && a.every((x, i) => AGENT_FIELDS.every((k) => x[k] === b[i][k]));
const sameRecord = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

function clear(): void {
  agentList.value = [];
  selfAgents.value = {};
  agentPanel.value = null;
}

async function listOnce(): Promise<void> {
  const c = agentClient();
  if (!c || !hubOn.value) return clear();
  try {
    const r = await c.request<AgentsList>("_localcode/agents/list");
    const list = Array.isArray(r?.agents) ? r.agents : [];
    const self = r?.self ?? {};
    // Most changes are one agent's state: an unchanged list re-renders nothing.
    if (!sameAgents(list, agentList.value)) agentList.value = list;
    if (!sameRecord(self, selfAgents.value)) selfAgents.value = self;
  } catch {
    // An agent without the hub methods, or one that just stopped: the group keeps what it has.
    return;
  }
  // The open panel's agent left the hub.
  if (agentPanel.value && !agentList.value.some((a) => a.id === agentPanel.value)) agentPanel.value = null;
}

let loading: Promise<void> | null = null;
let again = false;

/** Asks the agent for the list; calls while one is out make one more request after it, not one each. */
export function loadAgents(): Promise<void> {
  if (loading) { again = true; return loading; }
  const run = (async () => {
    do { again = false; await listOnce(); } while (again);
  })().finally(() => { loading = null; });
  loading = run;
  return run;
}

onAgentNotification((method) => { if (method === "_localcode/agents/changed") void loadAgents(); });

// A started (or restarted) agent with the hub on lists the agents; a stopped agent or the hub turned
// off empties the group, since nothing in it can be reached then.
effect(() => {
  const on = live.value;
  queueMicrotask(() => { if (on) void loadAgents(); else clear(); });
});

/** Opens an agent's panel. This app's own chats are never in the group: the chat list shows their state. */
export function openAgent(id: string): void {
  agentPanel.value = id;
}

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const NOT_RUNNING = "The agent is not running.";

/** Sends `text` to the agent as from "you"; resolves with the reason in words when it did not go out. */
export async function sendToAgent(id: string, text: string): Promise<string | null> {
  const c = agentClient();
  if (!c) return agentStatus.value.error ?? NOT_RUNNING;
  try {
    await c.request("_localcode/agents/send", { target: id, text });
    return null;
  } catch (e) {
    return errText(e);
  }
}

/** The agent's last answer (null when it has none yet) and its state, or why it could not be read. */
export async function readAgent(id: string): Promise<{ answer: string | null; state: AgentState } | { error: string }> {
  const c = agentClient();
  if (!c) return { error: agentStatus.value.error ?? NOT_RUNNING };
  try {
    const r = await c.request<AgentRead>("_localcode/agents/read", { target: id });
    return { answer: r?.answer || null, state: r?.state ?? "idle" };
  } catch (e) {
    return { error: errText(e) };
  }
}
