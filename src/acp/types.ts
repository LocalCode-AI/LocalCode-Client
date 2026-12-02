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
  /**
   * subagent: the task call names its subagent (LocalCode's task tool). parent: a subagent's own
   * step, the id of the task call it belongs to; it is drawn on that call's branch.
   */
  _meta?: { localcode?: { dangerous?: boolean; reason?: string; hunks?: unknown; parent?: unknown; subagent?: unknown } };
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

/**
 * A session config option (ACP). LocalCode sends one, id "thinking" in category "thought_level", for
 * a model that can be told to think or not; none for one that can not.
 */
export interface ConfigOption {
  id: string;
  name: string;
  description?: string;
  category?: string;
  type: "select";
  currentValue: string;
  options: Array<{ value: string; name: string; description?: string }>;
}

export type SessionUpdate =
  // queued: your message waited for the turn before it and starts now (late: it was a steer that came too late).
  // steer: your message sent into the running turn, which the model has now.
  | { sessionUpdate: "user_message_chunk"; content: ContentBlock; _meta?: { localcode?: { from?: string; turn?: number; queued?: boolean; late?: boolean; steer?: boolean; goal?: boolean } } }
  | { sessionUpdate: "agent_message_chunk"; content: ContentBlock }
  | { sessionUpdate: "agent_thought_chunk"; content: ContentBlock }
  | ({ sessionUpdate: "tool_call" } & ToolCall)
  | ({ sessionUpdate: "tool_call_update" } & ToolCallUpdate)
  | { sessionUpdate: "available_commands_update"; availableCommands: AvailableCommand[] }
  | { sessionUpdate: "current_mode_update"; currentModeId: ChatMode }
  // The session's config options, whole each time (thinking on or off: another model may take other values).
  | { sessionUpdate: "config_option_update"; configOptions: ConfigOption[] }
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

export interface NewSessionResult { sessionId: string; modes: SessionModeState; configOptions?: ConfigOption[] }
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
  /** A turn runs in it right now: set when the list is asked, so a reloaded page shows it at once. */
  running?: boolean;
  /** It waits for your answer to a question (asked again once the chat is opened). */
  waiting?: boolean;
  /** A thread of a coordinator chat (`/threads`): which one, its number and where it stands. */
  thread?: ThreadLink;
  /** A coordinator chat: how its threads stand. */
  threads?: ThreadCounts;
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

/**
 * A ready-made server the agent can add (`_localcode/mcp/templates`): shown with its exact command
 * before anything is added; `_localcode/mcp/add {cwd?, template, confirmed: true}` adds it.
 */
export interface McpTemplateView {
  id: string;
  title: string;
  description: string;
  /** The exact command line it runs, version pinned. */
  command: string;
  license: string;
  homepage: string;
  needs: string;
  firstStart: string;
  /** One of the user's servers already has its name. */
  added: boolean;
}
export interface McpTemplatesList { templates: McpTemplateView[] }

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

/** A command the agent left running in the background (run_shell with background), as `_localcode/jobs/*` report it. */
export interface JobView {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  state: "running" | "exited" | "stopped";
  endedAt?: number;
  /** Set once it exited by itself; null when a signal ended it. */
  exitCode?: number | null;
  /** Local web addresses it printed (a dev server's), first seen first; an older agent sends none. */
  urls?: string[];
}
/** `_localcode/jobs/output`: the command as it is now and its newest output. */
export interface JobOutput { job: JobView; output: string }

// ── Context (`_localcode/context`) ─────────────────────────────────────────

export type ContextPartId = "system" | "rules" | "skills" | "tools" | "history" | "attachments";

/** One part of what the next request takes, estimated at about 4 characters a token. */
export interface ContextPart { id: ContextPartId; label: string; tokens: number; detail: string }

/** `_localcode/context {sessionId}`: what fills a chat's context window. */
export interface ContextReport {
  parts: ContextPart[];
  /** The parts added up. */
  total: number;
  /** The model's window; null when the server does not say. */
  limit: number | null;
  /** Tokens of the last request as the model server counted them; 0 before the first one. */
  lastRequest: number;
  native: boolean | null;
}

/**
 * A message waiting in a LocalCode chat (`_localcode/queue`): one of yours (or another agent's,
 * `from`) for after the running turn, or a steer the model has not got yet. late: a steer the turn
 * ended before, waiting as a message of its own.
 */
export interface QueuedMessage { id: string; text: string; kind: "prompt" | "steer"; from?: string; late?: boolean }
/** What waits in a chat; paused: a stop left it, and it runs again only when resumed. */
export interface QueueView { paused: boolean; items: QueuedMessage[] }

/**
 * A chat's goal (`/goal`, `_localcode/goal/*`): what the agent works toward over many turns. active:
 * it works on it; paused: it waits for you; met: the check after a turn found it reached; exhausted:
 * the budget is used up. phase: what it does right now (a turn, the check, a permission waits).
 */
export type GoalStatus = "active" | "paused" | "met" | "exhausted";
export type GoalPhase = "working" | "checking" | "waiting" | "idle";
/** steps: turns (always set); ms: working time; tokens: what the model wrote. */
export interface GoalBudget { steps: number; ms?: number; tokens?: number }
export interface GoalView {
  text: string; status: GoalStatus; phase: GoalPhase; budget: GoalBudget;
  used: { steps: number; ms: number; tokens: number };
  /** Why it is paused, met or used up. */
  note?: string;
  /** What the last check found missing. */
  check?: string;
  updatedAt: number;
}

/**
 * Threads (`/threads`, `_localcode/threads/*`): a coordinator chat splits a goal into threads,
 * parallel chats that each work on one part on a branch of their own. queued: waits for a free
 * slot (the setting "threads at once"); waiting: a permission card waits for you; stopped:
 * LocalCode closed while it ran.
 */
export type ThreadStatus = "queued" | "starting" | "running" | "waiting" | "done" | "failed" | "cancelled" | "stopped";
export type ThreadAgent = "localcode" | AgentKind;
export type ThreadOutcome = "merged" | "kept" | "discarded";
export type BoardState = "planning" | "proposed" | "running" | "paused" | "done";
export interface PlanItem { title: string; task: string; agent: ThreadAgent }
export interface ThreadRecord extends PlanItem {
  index: number;
  status: ThreadStatus;
  /** Its chat; null until it starts. */
  chatId: string | null;
  /** Its branch, and the branch it came from, when it works on one. */
  branch?: string;
  base?: string;
  /** Why it works in your folder rather than on a branch of its own. */
  note?: string;
  lastStep?: string;
  /** Its report: the answer of its latest turn. */
  result?: string;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  outcome?: ThreadOutcome;
}
export interface BoardView {
  coordinator: string;
  goal: string;
  cwd: string;
  state: BoardState;
  paused: boolean;
  /** Threads that may run at once (the setting). */
  parallel: number;
  /** A plan the coordinator proposed, waiting for you. */
  plan: PlanItem[] | null;
  threads: ThreadRecord[];
  /** Who a thread may go to. */
  agents: ThreadAgent[];
}
export interface ThreadLink { coordinator: string; index: number; status: ThreadStatus; title: string }
export interface ThreadCounts { total: number; running: number; waiting: number; queued: number; done: number; failed: number; state: BoardState }

// ── Automations (`_localcode/automations/*`): tasks the agent runs on a schedule while the app is open ──
/** When it runs: daily or on weekdays at a local time, every N hours, or once. */
export type AutomationSchedule =
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  | { kind: "hours"; every: number; from?: number }
  | { kind: "once"; at: number };
export type AutomationMode = "build" | "plan";
export type AutomationResult = "running" | "done" | "failed" | "cancelled" | "skipped";
export interface AutomationRun {
  id: string;
  at: number;
  chatId: string | null;
  result: AutomationResult;
  by: "schedule" | "manual" | "cli";
  /** It ran late, once, for this time, which passed while LocalCode was closed. */
  missed?: number;
  note?: string;
}
export interface AutomationView {
  id: string;
  name: string;
  cwd: string;
  prompt: string;
  schedule: AutomationSchedule;
  mode: AutomationMode;
  /** What runs without asking: edit, shell, git, web, a tool or a command. */
  allow: string[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  /** Newest first. */
  runs: AutomationRun[];
  /** When it runs next; null when off or never again. */
  next: number | null;
  /** The schedule in words. */
  when: string;
  running: { runId: string; chatId: string } | null;
}
export interface AutomationsList {
  automations: AutomationView[];
  /** This app's agent keeps the clock (another LocalCode may keep it instead). */
  clock: boolean;
  error?: string;
}
export interface AutomationInput {
  id?: string;
  name: string;
  cwd: string;
  prompt: string;
  schedule: AutomationSchedule;
  mode: AutomationMode;
  allow: string[];
  enabled: boolean;
}
/** `_localcode/automations/run`: a run starts (with its chat's summary) or ends. */
export interface AutomationRunNotice {
  automationId: string;
  name: string;
  runId: string;
  chatId: string | null;
  state: "start" | "end";
  result?: AutomationResult;
  missed?: number;
  note?: string;
  chat?: ChatSummary;
}

// ── Usage (`_localcode/usage`): what LocalCode counted on this computer ──
export type UsageRange = "today" | "7d" | "30d";
/** Where a turn ran: a project chat, a quick chat or the terminal. */
export type UsageArea = "code" | "chat" | "terminal";
/** One calendar day (YYYY-MM-DD in the zone asked for); `tokensIn` null: no server counted them. */
export interface UsageDay { day: string; turns: number; tokensOut: number; tokensIn: number | null }
/** `model` null: turns from before the model was recorded. */
export interface UsageModel { model: string | null; turns: number; tokensOut: number; medianTokensPerSec: number | null }
export interface UsageTool { tool: string; kind: ToolKind; calls: number; failed: number }
export interface UsageKind { kind: ToolKind; calls: number; failed: number }
export interface UsageReport {
  range: UsageRange;
  timeZone: string;
  days: UsageDay[];
  totals: { turns: number; tokensOut: number; tokensIn: number | null };
  turnTime: { medianMs: number; longestMs: number; totalMs: number } | null;
  models: UsageModel[];
  tools: UsageTool[];
  kinds: UsageKind[];
  files: { files: number; added: number; removed: number };
  chats: Record<UsageArea, number>;
  agents: Array<{ agent: string; name: string; chats: number }>;
  /** Turns dated by their chat's last change (from before turns kept their time). */
  undated: number;
  generatedAt: number;
}

// ── The changes view (`_localcode/changes/*`) ────────────────────────────────

/** One file the agent changed in a chat: its hunks against how it was before, and its hash now (a revert sends it back). */
export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "deleted";
  added: number;
  removed: number;
  hunks: Hunk[];
  hash: string;
  /** binary or large: no lines to show; unavailable: its content from before was not kept. */
  note?: "binary" | "large" | "unavailable";
  /** Its hunks can be reverted one by one. */
  hunkRevert: boolean;
}

/** `_localcode/changes/list`: what the agent changed in this chat (or, on a branch of its own, what the branch changed). */
export interface ChatChanges {
  source: "chat" | "branch";
  branch?: string;
  base?: string;
  files: ChangedFile[];
  added: number;
  removed: number;
  incomplete: boolean;
  truncated: boolean;
}

/** `_localcode/changes/summary`: the counts for the chat's header. */
export interface ChangesSummary { files: number; added: number; removed: number }

// ── Full text search over every chat (`_localcode/chats/search`) ──

/** A chat that has every word: the best place in it, as one line with the words marked. */
export interface ChatSearchHit {
  id: string;
  title: string;
  cwd: string;
  kind: ChatKind;
  agent?: AgentKind;
  updatedAt: number;
  /** The title only matched, or a message. */
  where: "title" | "message";
  role?: "user" | "assistant";
  /** One line around the match, "…" where it was cut. */
  snippet: string;
  /** Ranges [start, end) in `snippet` to light up. */
  marks: Array<[number, number]>;
  /** A piece of the message's own text around the match, to find it in the opened chat. */
  anchor?: string;
  /** Earlier messages that hold `anchor` too. */
  nth?: number;
  /** Messages in the chat that match. */
  matches: number;
}

export interface ChatSearchResult {
  query: string;
  terms: string[];
  hits: ChatSearchHit[];
  searched: number;
  more: boolean;
}

// ── Your notes for every project (`_localcode/memory/*`) ──

export interface MemoryView {
  /** The file as named to you: ~/.localcode/LOCALCODE.md. */
  file: string;
  /** Where it is on this computer, to open it in an editor. */
  path: string;
  exists: boolean;
  notes: string[];
  /** Lines of other text in the file, edited in the file itself. */
  otherLines: number;
  chars: number;
  limit: number;
}
