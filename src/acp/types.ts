// ACP v1 shapes the app uses, plus the `_localcode/*` extension results.
// Mirrors what `localcode acp` sends (LocalCode plan 1, Task 4).

export interface RpcError { code: number; message: string; data?: unknown }

// ── Content ──────────────────────────────────────────────────────────────────

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string; uri?: string }
  | { type: "resource_link"; uri: string; name: string; mimeType?: string; title?: string; description?: string; size?: number }
  | { type: "resource"; resource: { uri: string; text: string; mimeType?: string } | { uri: string; blob: string; mimeType?: string } };

// ── Tool calls ───────────────────────────────────────────────────────────────

export type ToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "other";
export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed";

export type ToolCallContent =
  | { type: "content"; content: ContentBlock }
  | { type: "diff"; path: string; oldText: string | null; newText: string };

export interface ToolCallLocation { path: string; line?: number }

export interface ToolCall {
  toolCallId: string;
  title: string;
  kind?: ToolKind;
  status?: ToolCallStatus;
  content?: ToolCallContent[];
  locations?: ToolCallLocation[];
  rawInput?: unknown;
  rawOutput?: { output?: string; error?: string };
  _meta?: { localcode?: { dangerous?: boolean; reason?: string; hunks?: unknown } };
}

/**
 * One hunk of a change LocalCode asks about (its permission's `_meta.localcode.hunks`): lines
 * from oldStart (1-based) are replaced by newLines; before and after are unchanged lines around it.
 */
export interface Hunk {
  oldStart: number;
  newStart: number;
  oldLines: string[];
  newLines: string[];
  before: string[];
  after: string[];
}

/** Only the id is required; every other field replaces the stored one when present. */
export type ToolCallUpdate = { toolCallId: string } & Partial<Omit<ToolCall, "toolCallId">>;

// ── Sessions ─────────────────────────────────────────────────────────────────

export type ChatMode = "build" | "plan" | "debug";
export type StopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";

export interface SessionMode { id: ChatMode; name: string; description?: string }
export interface SessionModeState { currentModeId: ChatMode; availableModes: SessionMode[] }

export interface AvailableCommand { name: string; description: string; input?: { hint: string } | null }

export type SessionUpdate =
  | { sessionUpdate: "user_message_chunk"; content: ContentBlock; _meta?: { localcode?: { from?: string; turn?: number } } }
  | { sessionUpdate: "agent_message_chunk"; content: ContentBlock }
  | { sessionUpdate: "agent_thought_chunk"; content: ContentBlock }
  | ({ sessionUpdate: "tool_call" } & ToolCall)
  | ({ sessionUpdate: "tool_call_update" } & ToolCallUpdate)
  | { sessionUpdate: "available_commands_update"; availableCommands: AvailableCommand[] }
  | { sessionUpdate: "current_mode_update"; currentModeId: ChatMode }
  | { sessionUpdate: "usage_update"; used: number; size: number }
  | { sessionUpdate: "notice"; severity: "info" | "error"; title: string; code?: ErrorCode }
  // The agent's to-do list (ACP's plan): the whole list each time, replacing the one before.
  | { sessionUpdate: "plan"; entries: PlanEntry[] };

export type PlanStatus = "pending" | "in_progress" | "completed";
export interface PlanEntry { content: string; status: PlanStatus; priority?: "high" | "medium" | "low" }

/** Why a turn failed, when the agent knows (an error notice's `code`). */
export type ErrorCode = "provider_unreachable" | "model_not_found" | "stream_stalled";

export interface SessionNotification { sessionId: string; update: SessionUpdate }

// ── Permissions ──────────────────────────────────────────────────────────────

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

export interface PermissionRequest {
  sessionId: string;
  toolCall: ToolCallUpdate;
  options: PermissionOption[];
}

/** rejectHunks: hunks of the change left out; sent as the answer's `_meta.localcode.rejectHunks`. */
export type PermissionOutcome = { outcome: "selected"; optionId: string; rejectHunks?: number[] } | { outcome: "cancelled" };

// ── Method results ───────────────────────────────────────────────────────────

export interface InitializeResult {
  protocolVersion: number;
  agentCapabilities: {
    loadSession?: boolean;
    promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean };
  };
  agentInfo?: { name: string; title?: string; version: string };
  authMethods: unknown[];
}

export interface NewSessionResult { sessionId: string; modes: SessionModeState }
export interface PromptResult { stopReason: StopReason }

// ── `_localcode/*` extension results ─────────────────────────────────────────

/**
 * `code`: a project chat with tools in its folder. `chat`: a quick question with no folder and no
 * file or shell access (`cwd` is empty). Older agents leave `kind` out: those are code chats.
 */
export type ChatKind = "code" | "chat";
/** The other coding agents the app can open chats with. */
export type AgentKind = "claude" | "codex" | "gemini" | "opencode";
/** What the sidebar shows: quick chats, LocalCode's project chats, or chats with other agents. */
export type Area = ChatKind | "agents";
/** A session of another agent that ran in a terminal, as `_localcode/agents/sessions` lists it. */
export interface ExternalSession {
  agent: AgentKind; sessionId: string; title: string; cwd: string; updatedAt: number;
  /** Written to in the last minutes: probably still open in a terminal. */
  live: boolean;
  /** The chat it was opened as, if it was. */
  chatId: string | null;
  /** Where it ran: the agent's command line, its desktop app, or an editor. */
  source?: "terminal" | "desktop" | "editor";
}
/** One of the other agents, as `_localcode/agents/kinds` reports it. */
export interface AgentKindInfo { kind: AgentKind; title: string; available: boolean; command: string; setup: string }

export interface ChatSummary {
  id: string; title: string; cwd: string; mode: ChatMode; kind?: ChatKind; updatedAt: number;
  /** Set on a chat with another agent (Claude Code, Codex, ...), which LocalCode only passes on. */
  agent?: AgentKind;
  /** A chat on a branch of its own: `cwd` is then its worktree, `project` the folder it belongs to. */
  worktree?: { branch: string; base: string; project: string };
  /** A chat opened from another agent's session still open in a terminal: what comes in there shows here, until you write. */
  following?: boolean;
}

export type SettingKind = "toggle" | "choice" | "number" | "text" | "action";

export interface SettingView {
  id: string;
  group: string;
  label: string;
  hint: string;
  kind: SettingKind;
  /** The value as shown. */
  value: string;
  on?: boolean;
  choices?: string[];
  step?: number;
  min?: number;
  max?: number;
  raw?: string | number;
  /**
   * `trusted` only: the folders themselves; `_localcode/settings/set` with the
   * remaining list removes one. Older agents leave it out.
   */
  list?: string[];
  /**
   * `permissions` only: the user's permission rules by kind; `_localcode/settings/set` with a whole
   * new set changes them. Older agents leave it out.
   */
  rules?: PermissionRuleSet;
}

/** The user's permission rules: deny first, then ask, then allow ("shell(npm test)", "edit(src/**)"). */
export interface PermissionRuleSet { allow: string[]; ask: string[]; deny: string[] }

/** `_localcode/settings/get`, also returned by `_localcode/settings/set`. */
export interface SettingsPayload { groups: string[]; settings: SettingView[] }

/** `_localcode/models/list` */
export interface ModelList { provider: string; current: string; models: string[] }

/** `_localcode/undo` params: only that chat's changes, since chats share the agent process. */
export interface UndoParams { sessionId: string; all?: boolean }

/** `_localcode/undo` returns an array of these. */
export interface UndoneChange { path: string; action: "restored" | "removed" }

/**
 * `_localcode/rewind`: back to before your message number `turn` (counted from 0, other agents'
 * messages left out; replayed messages carry it as `_meta.localcode.turn`). `all`: the chat and
 * the files, `chat`: the chat only, `files`: the files only. `dryRun` only says what it would do;
 * files you changed since the agent did are kept unless `overwrite`.
 */
export type RewindMode = "all" | "chat" | "files";
export interface RewindParams { sessionId: string; turn: number; mode?: RewindMode; dryRun?: boolean; overwrite?: boolean }
/** What going back would do to one file, its path relative to the chat's folder. `changed`: you changed it since the agent did. */
export interface RewindFilePlan { path: string; action: "restore" | "remove" | "none" | "unavailable"; changed: boolean }
/** `_localcode/rewind` with `dryRun`. `tracked` is false when the agent kept no file checkpoints for that message. */
export interface RewindPreview { turn: number; text: string; files: RewindFilePlan[]; incomplete: boolean; tracked: boolean }
export interface RewindFileOutcome { path: string; outcome: "restored" | "removed" | "kept" | "unavailable" | "failed"; error?: string }
/** `_localcode/rewind`. */
export interface RewindResult { turn: number; text: string; mode: RewindMode; files: RewindFileOutcome[]; incomplete: boolean; tracked: boolean }

/** `_localcode/info` */
export interface LocalcodeInfo { version: string; configPath: string; workspaceDir: string }

/** `_localcode/fs/complete` returns up to 50 of these, best first. */
export type FsCompletion = string;

// ── Agents on the hub (`_localcode/agents/*`) ───────────────────────────────

/** `done`: its last turn finished and its answer can be read; it turns `idle` with the next prompt. */
export type AgentState = "idle" | "working" | "blocked" | "done";

/** One agent on this computer's hub: a LocalCode chat (this app's or another process's) or a foreign agent. */
export interface AgentInfo {
  id: string;
  /** Chat title, or the folder name until there is one; a foreign agent's kind, such as "claude" or "codex 2". */
  name: string;
  kind: "localcode" | "foreign";
  cwd: string;
  state: AgentState;
  pid: number;
  updatedAt: number;
}

/** `_localcode/agents/list`: every agent, and which of them are this app's chats (session id to agent id). */
export interface AgentsList { agents: AgentInfo[]; self: Record<string, string> }

/** `_localcode/agents/read {target}`: an empty or null answer means there is none yet. */
export interface AgentRead { answer: string | null; state: AgentState }

/** `_localcode/agents/send` params; it goes out as from "you" and answers `{}` once the agent took it. */
export interface AgentSendParams { target: string; text: string }

// ── Skills (`_localcode/skills/*`) ───────────────────────────────────────────

/** `user`: the home folder's skills; `project`: the chat folder's, only when that folder is trusted. */
export type SkillScope = "user" | "project";

/** One row of `_localcode/skills/list`. `editable` is false outside a `.localcode/skills` folder. */
export interface SkillRow {
  name: string;
  description: string;
  scope: SkillScope;
  /** The SKILL.md file. */
  path: string;
  enabled: boolean;
  editable: boolean;
  warnings: string[];
}

/** `_localcode/skills/list {cwd?}` */
export interface SkillsList { skills: SkillRow[]; skipped?: { path: string; reason: string }[] }

/** `_localcode/skills/get {name, cwd?}`; `truncated` bodies cannot be edited here. */
export interface SkillDetail {
  name: string;
  description: string;
  body: string;
  path: string;
  scope: SkillScope;
  editable: boolean;
  truncated?: boolean;
}

/** `_localcode/skills/save` params; it answers `{ path }` or refuses with a sentence for the user. */
export interface SkillSaveParams {
  name: string;
  description: string;
  body: string;
  scope: SkillScope;
  cwd?: string;
  overwrite?: boolean;
}

// ── Hooks (`_localcode/hooks/list`) ─────────────────────────────────────────

export type HookEvent = "sessionStart" | "userPromptSubmit" | "preToolUse" | "postToolUse" | "stop";

/** One hook: the user's own (config.json) or the open folder's (.localcode/settings.json). */
export interface HookView {
  event: HookEvent;
  /** Tools or groups it runs for, such as "edit"; "" for every tool, or for a turn event. */
  match: string;
  run: string;
  name: string;
  source: "user" | "project";
  /** False for a folder's hooks while the folder is not trusted. */
  active: boolean;
  timeoutS: number;
}

/** `_localcode/hooks/list {cwd?}`: listed only, they are edited in the files. */
export interface HooksList {
  hooks: HookView[];
  userFile: string;
  projectFile: string | null;
  projectTrusted: boolean;
  problems: string[];
}

// ── MCP servers (`_localcode/mcp/*`) ────────────────────────────────────────

/** untrusted: a project's server in a folder that is not trusted; needs-approval: not allowed to start yet. */
export type McpStatus = "off" | "starting" | "connected" | "error" | "untrusted" | "needs-approval";

/** One server as the agent shows it: never a secret's value, only the names of its env variables or headers. */
export interface McpServerView {
  name: string;
  scope: "user" | "project";
  source: string;
  status: McpStatus;
  /** Why it failed, or that it is restarting. */
  error?: string;
  enabled: boolean;
  transport: "stdio" | "http" | "sse";
  /** The command line, or the URL without its query. */
  target: string;
  secrets: string[];
  /** Its tools by their own names, while it is connected. */
  tools: string[];
}

/** `_localcode/mcp/list {cwd?}`, also returned by `_localcode/mcp/set {cwd?, name, enabled}`. */
export interface McpServersList { servers: McpServerView[] }

/** `_localcode/worktree/*`: whether a chat can work on a branch of its own, and the one it has. */
export interface WorktreeView {
  available: boolean;
  reason?: string;
  /** The folder the chat works in now. */
  cwd: string;
  worktree?: { branch: string; base: string; path: string; project: string; exists: boolean; changed: number; ahead: number | null };
}

export interface WorktreeReviewFile { path: string; status: "added" | "modified" | "deleted" | "renamed"; added: number; removed: number }

/** `_localcode/worktree/review`: what the branch changed since it left its base, as a unified diff. */
export interface WorktreeReview { branch: string; base: string; files: WorktreeReviewFile[]; diff: string; truncated: boolean }

/** `_localcode/worktree/merge`: merged, or not (a conflict, or nothing to merge), with the chat's new state. */
export type WorktreeMerge = WorktreeView & { merged: boolean; message: string; conflicts?: string[]; nothing?: boolean };
