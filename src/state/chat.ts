import type {
  ConfigOption, ContentBlock, ErrorCode, Hunk, PermissionOption, PermissionRequest, PlanEntry, PlanStatus, SessionUpdate, ToolCallContent, ToolCallStatus,
} from "../acp/types";

export type Item =
  // turn: your message number in the agent's transcript (rewind), when the agent sent it.
  // goal: the chat's goal sent it on its own (a step toward it), not you.
  | { type: "user"; id: string; text: string; from?: string; turn?: number; goal?: true }
  | { type: "assistant"; id: string; text: string; thought: string }
  | {
      // "cancelled": the turn ended while the step was still pending or running (endTurn).
      type: "tool"; id: string; title: string; kind: string; status: ToolCallStatus | "cancelled"; output: string;
      diff?: { path: string; oldText: string; newText: string }; dangerous?: boolean; reason?: string;
      // The change in hunks, when LocalCode asks about one with several: the card may leave some out.
      hunks?: Hunk[];
      // A subagent (LocalCode's task tool): on its task call, its name; on its own steps, the task
      // call's id (parent) and its name. Those steps are drawn on the task call's branch.
      subagent?: string; parent?: string;
      // The file the step is about (its first location), for "Open in preview".
      path?: string;
    }
  | { type: "notice"; id: string; text: string; tone: "info" | "error"; code?: ErrorCode }
  // Your message sent into the running turn (steer): a step on its thread, where the model got it.
  | { type: "steer"; id: string; text: string }
  // The agent's to-do list: one per turn, replaced where it stands by each new version (applyPlan).
  | { type: "plan"; id: string; entries: PlanEntry[] };

type ToolItem = Extract<Item, { type: "tool" }>;
type AssistantItem = Extract<Item, { type: "assistant" }>;

export interface PendingPermission { toolCallId: string; options: PermissionOption[] }

export interface ChatState {
  items: Item[];
  running: boolean;
  mode: string;
  usage?: { used: number; size: number };
  permission?: PendingPermission;
  /** The session's config options from the agent (thinking on or off). */
  configOptions?: ConfigOption[];
}

export const MAX_TOOL_OUTPUT = 20_000;

export function emptyChat(mode = "build"): ChatState {
  return { items: [], running: false, mode };
}

/** The chat's thinking switch (a select of category thought_level), when its model has one. */
export function thinkingOption(s: ChatState): ConfigOption | undefined {
  return s.configOptions?.find((o) => o.category === "thought_level" && o.type === "select" && o.options.length > 1);
}

const textOf = (c: ContentBlock): string => (c.type === "text" ? c.text : "");

/** Only the newest output matters in a long-running command, so keep the tail. */
const cap = (s: string) => (s.length > MAX_TOOL_OUTPUT ? s.slice(-MAX_TOOL_OUTPUT) : s);

// Items are append-only, so the position is a stable id within one chat.
const nextId = (s: ChatState) => `i${s.items.length}`;

/** The assistant item currently being written; a new one starts if the last item is something else. */
function withAssistant(s: ChatState, edit: (a: AssistantItem) => AssistantItem): ChatState {
  const items = s.items.slice();
  const last = items[items.length - 1];
  if (last?.type === "assistant") items[items.length - 1] = edit(last);
  else items.push(edit({ type: "assistant", id: nextId(s), text: "", thought: "" }));
  return { ...s, items };
}

/** The file a step names: its first location, else the file its diff changes. */
function stepPath(u: { locations?: Array<{ path?: unknown }>; content?: ToolCallContent[] }): string | undefined {
  const p = Array.isArray(u.locations) ? u.locations[0]?.path : undefined;
  if (typeof p === "string" && p) return p;
  const d = u.content?.find((x) => x.type === "diff");
  return d && d.type === "diff" && typeof d.path === "string" && d.path ? d.path : undefined;
}

function toolFields(c: { content?: ToolCallContent[]; rawOutput?: { output?: string; error?: string } }) {
  const out: { output?: string; diff?: { path: string; oldText: string; newText: string } } = {};
  if (c.content) {
    const text = c.content.map((x) => (x.type === "content" ? textOf(x.content) : "")).join("");
    const diff = c.content.find((x) => x.type === "diff");
    if (text) out.output = cap(text);
    if (diff && diff.type === "diff") out.diff = { path: diff.path, oldText: diff.oldText ?? "", newText: diff.newText };
  }
  if (out.output === undefined && c.rawOutput) {
    const raw = c.rawOutput.error ?? c.rawOutput.output;
    if (raw) out.output = cap(raw);
  }
  return out;
}

export function applyUpdate(s: ChatState, u: SessionUpdate): ChatState {
  switch (u.sessionUpdate) {
    case "user_message_chunk": {
      const text = textOf(u.content);
      // A steer is a step of the running turn, never a message that starts one.
      if (u._meta?.localcode?.steer === true) return { ...s, items: [...s.items, { type: "steer", id: nextId(s), text }] };
      const from = u._meta?.localcode?.from;
      const n = u._meta?.localcode?.turn;
      const turn = Number.isInteger(n) && (n as number) >= 0 ? (n as number) : undefined;
      const goal = u._meta?.localcode?.goal === true && from === undefined;
      const last = s.items[s.items.length - 1];
      // A numbered message is whole: two of yours in a row stay two. So is one that waited in the queue.
      if (last?.type === "user" && last.from === from && last.turn === turn && u._meta?.localcode?.queued !== true) {
        return { ...s, items: [...s.items.slice(0, -1), { ...last, text: last.text + text }] };
      }
      // Even an empty sender is someone else, never you.
      return {
        ...s,
        items: [...s.items, { type: "user", id: nextId(s), text, ...(from !== undefined ? { from } : {}), ...(turn !== undefined ? { turn } : {}), ...(goal ? { goal: true as const } : {}) }],
      };
    }
    case "agent_message_chunk":
      return withAssistant(s, (a) => ({ ...a, text: a.text + textOf(u.content) }));
    case "agent_thought_chunk":
      return withAssistant(s, (a) => ({ ...a, thought: a.thought + textOf(u.content) }));
    case "tool_call": {
      // A repeated id (the permission's pending call after a start) updates instead of duplicating,
      // but only while the earlier call is unfinished; a finished one with a reused id is a new call.
      if (s.items.some((i) => i.type === "tool" && i.id === u.toolCallId && (i.status === "pending" || i.status === "in_progress"))) {
        return applyUpdate(s, { ...u, sessionUpdate: "tool_call_update" });
      }
      const fields = toolFields(u);
      const dangerous = u._meta?.localcode?.dangerous;
      const reason = u._meta?.localcode?.reason;
      const hunks = cleanHunks(u._meta?.localcode?.hunks);
      const parent = cleanId(u._meta?.localcode?.parent);
      const subagent = cleanName(u._meta?.localcode?.subagent);
      const item: ToolItem = {
        type: "tool", id: u.toolCallId, title: u.title, kind: u.kind ?? "other", status: u.status ?? "in_progress",
        output: fields.output ?? "", ...(fields.diff ? { diff: fields.diff } : {}), ...(dangerous ? { dangerous } : {}),
        ...(reason ? { reason } : {}), ...(hunks ? { hunks } : {}),
        // A step can only hang off a call that came before it, never off itself.
        ...(parent && parent !== u.toolCallId ? { parent } : {}), ...(subagent ? { subagent } : {}),
        ...(stepPath(u) ? { path: stepPath(u) } : {}),
      };
      return { ...s, items: [...s.items, item] };
    }
    case "tool_call_update": {
      // Newest first, so a reused id reaches the latest call.
      let idx = s.items.length - 1;
      while (idx >= 0 && !(s.items[idx].type === "tool" && s.items[idx].id === u.toolCallId)) idx--;
      if (idx < 0) return s;
      const cur = s.items[idx] as ToolItem;
      const fields = toolFields(u);
      const dangerous = u._meta?.localcode?.dangerous;
      const reason = u._meta?.localcode?.reason;
      const hunks = cleanHunks(u._meta?.localcode?.hunks);
      const next: ToolItem = {
        ...cur,
        ...(u.title !== undefined ? { title: u.title } : {}),
        ...(u.kind !== undefined ? { kind: u.kind } : {}),
        ...(u.status !== undefined ? { status: u.status } : {}),
        ...(fields.output !== undefined ? { output: fields.output } : {}),
        ...(fields.diff ? { diff: fields.diff } : {}),
        ...(dangerous ? { dangerous } : {}),
        ...(reason ? { reason } : {}),
        ...(hunks ? { hunks } : {}),
        ...(stepPath(u) ? { path: stepPath(u) } : {}),
      };
      const items = s.items.slice();
      items[idx] = next;
      // A finished tool means its permission question is moot.
      const settled = u.status === "completed" || u.status === "failed";
      const drop = settled && s.permission?.toolCallId === u.toolCallId;
      return { ...s, items, permission: drop ? undefined : s.permission };
    }
    case "current_mode_update":
      return { ...s, mode: u.currentModeId };
    case "config_option_update":
      return { ...s, configOptions: Array.isArray(u.configOptions) ? u.configOptions : [] };
    case "usage_update":
      return { ...s, usage: { used: u.used, size: u.size } };
    case "notice":
      return addNotice(s, u.title, u.severity === "error" ? "error" : "info", u.code);
    case "plan":
      return applyPlan(s, u.entries);
    default:
      return s;
  }
}

/** A tool call id as the agent sent it, when it can be one: a short word, nothing else. */
function cleanId(raw: unknown): string | undefined {
  return typeof raw === "string" && /^[\w.:-]{1,128}$/.test(raw) ? raw : undefined;
}

/** A subagent's name, on one row: no control characters, at most 40 characters. */
function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const name = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return name || undefined;
}

/** Most hunks, and lines in all of them, a card shows; a bigger change is allowed or denied whole. */
export const MAX_HUNKS = 200;
const MAX_HUNK_LINES = 5000;

/**
 * Hunks as the agent sent them, only when every one is well formed: whole line numbers, lines of
 * text, in order without overlap, and two at least. Anything else is no hunks (the card then
 * allows or denies the change whole, and never names a hunk).
 */
export function cleanHunks(raw: unknown): Hunk[] | undefined {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_HUNKS) return undefined;
  const lines = (x: unknown): x is string[] => Array.isArray(x) && x.every((l) => typeof l === "string");
  const line = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1;
  const out: Hunk[] = [];
  let total = 0;
  let end = 0;
  for (const h of raw) {
    if (!h || typeof h !== "object") return undefined;
    const { oldStart, newStart, oldLines, newLines, before, after } = h as Record<string, unknown>;
    if (!line(oldStart) || !line(newStart) || !lines(oldLines) || !lines(newLines) || !lines(before) || !lines(after)) return undefined;
    if (oldStart - before.length < end + 1) return undefined;
    end = oldStart + oldLines.length - 1 + after.length;
    total += before.length + oldLines.length + newLines.length + after.length;
    if (total > MAX_HUNK_LINES) return undefined;
    out.push({ oldStart, newStart, oldLines, newLines, before, after });
  }
  return out;
}

/** More is no checklist; any agent can send a plan, so its size is capped here. */
export const MAX_PLAN_ENTRIES = 100;
const MAX_PLAN_TEXT = 500;
const PLAN_STATUSES: readonly PlanStatus[] = ["pending", "in_progress", "completed"];

/** A plan as another program sent it, made safe to draw: text only, known states, capped. */
function cleanPlan(raw: unknown): PlanEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanEntry[] = [];
  for (const e of raw.slice(0, MAX_PLAN_ENTRIES)) {
    if (!e || typeof e !== "object") continue;
    const content = typeof e.content === "string" ? e.content.replace(/\s+/g, " ").trim().slice(0, MAX_PLAN_TEXT) : "";
    if (!content) continue;
    const status = PLAN_STATUSES.includes(e.status) ? (e.status as PlanStatus) : "pending";
    out.push({ content, status });
  }
  return out;
}

/**
 * A new version of the agent's to-do list. It replaces the turn's list where it stands (same id,
 * so the card ticks off in place); a turn without one gets it as its next step.
 */
function applyPlan(s: ChatState, raw: unknown): ChatState {
  const entries = cleanPlan(raw);
  for (let i = s.items.length - 1; i >= 0; i--) {
    const it = s.items[i];
    if (it.type === "user") break;
    if (it.type === "plan") {
      const items = s.items.slice();
      items[i] = { ...it, entries };
      return { ...s, items };
    }
  }
  // An empty list where there is none: nothing to show.
  if (!entries.length) return s;
  return { ...s, items: [...s.items, { type: "plan", id: nextId(s), entries }] };
}

/**
 * The agent asks whether a tool may run. The card hangs off that tool's step, so a request for a
 * call the chat has not seen (or only seen finished) gets a step made from the request itself.
 */
export function requestPermission(s: ChatState, req: PermissionRequest): ChatState {
  const call = req.toolCall;
  const open = s.items.some((i) => i.type === "tool" && i.id === call.toolCallId && (i.status === "pending" || i.status === "in_progress"));
  const withStep = open ? s : applyUpdate(s, {
    ...call, sessionUpdate: "tool_call", title: call.title || "Run a tool", status: "pending",
  });
  return { ...withStep, permission: { toolCallId: call.toolCallId, options: req.options } };
}

/**
 * The turn is over (its prompt answered, cancelled, or the agent gone): steps it left pending or
 * running never finish now, so they settle as cancelled instead of looking busy forever.
 */
export function endTurn(s: ChatState): ChatState {
  const open = (i: Item) => i.type === "tool" && (i.status === "pending" || i.status === "in_progress");
  const items = s.items.some(open) ? s.items.map((i) => (open(i) ? { ...i, status: "cancelled" as const } : i)) : s.items;
  return { ...clearPermission(s), items, running: false };
}

export function clearPermission(s: ChatState): ChatState {
  return { ...s, permission: undefined };
}

export function addNotice(s: ChatState, text: string, tone: "info" | "error", code?: ErrorCode): ChatState {
  return { ...s, items: [...s.items, { type: "notice", id: nextId(s), text, tone, ...(code ? { code } : {}) }] };
}

export function addUser(s: ChatState, text: string): ChatState {
  return { ...s, items: [...s.items, { type: "user", id: nextId(s), text }] };
}

/** Your message number of a user item (how many of yours come before it), the `turn` rewind names; -1 for any other item. */
export function ownTurn(items: Item[], itemId: string): number {
  let n = 0;
  for (const it of items) {
    if (it.type !== "user" || it.from !== undefined) continue;
    if (it.id === itemId) return n;
    n++;
  }
  return -1;
}

/** The chat as it was before your message number `turn`: that message and everything after it go. */
export function cutAtOwnTurn(s: ChatState, turn: number): ChatState {
  let n = 0;
  const at = s.items.findIndex((it) => it.type === "user" && it.from === undefined && n++ === turn);
  if (at < 0) return s;
  return { ...s, items: s.items.slice(0, at), permission: undefined };
}
