import type {
  ContentBlock, ErrorCode, PermissionOption, PermissionRequest, SessionUpdate, ToolCallContent, ToolCallStatus,
} from "../acp/types";

export type Item =
  | { type: "user"; id: string; text: string; from?: string }
  | { type: "assistant"; id: string; text: string; thought: string }
  | {
      // "cancelled": the turn ended while the step was still pending or running (endTurn).
      type: "tool"; id: string; title: string; kind: string; status: ToolCallStatus | "cancelled"; output: string;
      diff?: { path: string; oldText: string; newText: string }; dangerous?: boolean; reason?: string;
    }
  | { type: "notice"; id: string; text: string; tone: "info" | "error"; code?: ErrorCode };

type ToolItem = Extract<Item, { type: "tool" }>;
type AssistantItem = Extract<Item, { type: "assistant" }>;

export interface PendingPermission { toolCallId: string; options: PermissionOption[] }

export interface ChatState {
  items: Item[];
  running: boolean;
  mode: string;
  usage?: { used: number; size: number };
  permission?: PendingPermission;
}

export const MAX_TOOL_OUTPUT = 20_000;

export function emptyChat(mode = "build"): ChatState {
  return { items: [], running: false, mode };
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
      const from = u._meta?.localcode?.from;
      const last = s.items[s.items.length - 1];
      if (last?.type === "user" && last.from === from) {
        return { ...s, items: [...s.items.slice(0, -1), { ...last, text: last.text + text }] };
      }
      // Even an empty sender is someone else, never you.
      return { ...s, items: [...s.items, { type: "user", id: nextId(s), text, ...(from !== undefined ? { from } : {}) }] };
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
      const item: ToolItem = {
        type: "tool", id: u.toolCallId, title: u.title, kind: u.kind ?? "other", status: u.status ?? "in_progress",
        output: fields.output ?? "", ...(fields.diff ? { diff: fields.diff } : {}), ...(dangerous ? { dangerous } : {}),
        ...(reason ? { reason } : {}),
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
      const next: ToolItem = {
        ...cur,
        ...(u.title !== undefined ? { title: u.title } : {}),
        ...(u.kind !== undefined ? { kind: u.kind } : {}),
        ...(u.status !== undefined ? { status: u.status } : {}),
        ...(fields.output !== undefined ? { output: fields.output } : {}),
        ...(fields.diff ? { diff: fields.diff } : {}),
        ...(dangerous ? { dangerous } : {}),
        ...(reason ? { reason } : {}),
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
    case "usage_update":
      return { ...s, usage: { used: u.used, size: u.size } };
    case "notice":
      return addNotice(s, u.title, u.severity === "error" ? "error" : "info", u.code);
    default:
      return s;
  }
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
