import { signal, type Signal } from "@preact/signals";
import { AcpClient, AGENT_STOPPED } from "../acp/client";
import { createTransport, onAppClosing, type Transport } from "../acp/transport";
import type {
  AgentKind, AgentKindInfo, AvailableCommand, ChatKind, ChatMode, ChatSummary, ConfigOption, ContentBlock, LocalcodeInfo, ModelList, NewSessionResult, PermissionOutcome, PromptResult, SettingsPayload,
  RewindMode, RewindPreview, RewindResult,
} from "../acp/types";
import {
  addNotice, addUser, applyUpdate, clearPermission, cutAtOwnTurn, emptyChat, endTurn, requestPermission, type ChatState,
} from "./chat";
import { AGENT_NAMES, chatArea, chatKind } from "./group";
import { PermissionResolvers } from "./permissions";
import { fillComposer, setAreaValue } from "./ui";
import { loadDisplay } from "./display";
import { initUpdates } from "./update";
import { initNotifications, notifyEvent, type ChatInfo } from "./notify";

export type Page = "chat" | "settings" | "skills" | "agents" | "overview" | "automations" | "usage" | "advent";
export interface AgentStatus { running: boolean; error: string | null }

export const chats = signal<ChatSummary[]>([]);
export const activeId = signal<string | null>(null);
export const chatStates = new Map<string, Signal<ChatState>>();
export const settings = signal<SettingsPayload | null>(null);
export const models = signal<ModelList | null>(null);
export const agentStatus = signal<AgentStatus>({ running: false, error: null });
export const page = signal<Page>("chat");
/** Errors that belong to no chat (a refused delete, a failed model switch). */
export const globalError = signal<string | null>(null);
/** Each chat's slash commands from its `available_commands_update`: a quick chat has fewer than a project chat. */
export const chatCommands = signal<ReadonlyMap<string, AvailableCommand[]>>(new Map());
/** The agent's last stderr lines, captured when it stops, for the banner. */
export const agentLog = signal<string[]>([]);
/** A turn failed because the model server did not answer; cleared by the next clean turn. */
export const serverDown = signal(false);
/** The agent's version and the one this app was built for (from scripts/agent-version.json's bundle), for Settings > About. */
export const agentVersions = signal<{ running: string | null; expected: string | null }>({ running: null, expected: null });
/** A quiet note that the agent is not the version the app was built for, such as a LOCALCODE_AGENT_JS override; once per pair. */
export const versionNotice = signal<string | null>(null);
/** The CLI commit this build bundles (resources/agent/COMMIT, `-dirty` for a local build with changes), for Settings > About. */
export const bundledAgentCommit: string | null = import.meta.env.VITE_AGENT_COMMIT || null;
/** Chats whose transcript is being replayed by the agent: what shows of them is not complete yet. */
export const loadingChats = signal<ReadonlySet<string>>(new Set());
/** False until the first connection is done: what shows then is not news, so it does not animate. */
export const booted = signal(false);
/** The other agents the app can open chats with; empty until the agent lists them (an older one never does). */
export const agentKinds = signal<AgentKindInfo[]>([]);

let client: AcpClient | null = null;
let transport: Transport | null = null;
// Chats running a turn another agent started (the agent's `_localcode/turn` start), and chats
// whose own session/prompt is still out. Either keeps a chat running.
const delivered = new Set<string>();
const ownTurns = new Set<string>();
// State modules that follow the agent's other notifications (agents.ts); kept across restarts.
const notificationListeners: Array<(method: string, params: unknown) => void> = [];
const permissions = new PermissionResolvers();
// Chats the current agent process knows (session/new or a successful session/load). A state
// object alone proves nothing: stray updates and error notices create states too.
const loaded = new Set<string>();
// Loads in flight: a second open (or a send) waits for the running one, since a second
// session/load would clear the state while the first replay is still arriving.
const loading = new Map<string, Promise<void>>();
// While a restart runs, the old process's exit must not look like the new one dying.
let restarting = false;
// Why the new process ended while a restart was connecting, if the backend said.
let restartExit: string | null = null;
// The new process ended while a restart was connecting, perhaps after it answered initialize.
let restartDied = false;
/** In a chat whose turn the agent took down with it; the banner says why. */
const STOPPED_IN_CHAT = "The agent stopped. Restart it from the banner.";
// Files sent with each user message (chat id, then item id), so Retry can send them again.
// Item ids restart when a chat reloads, so a reload forgets its entries.
const sentFiles = new Map<string, Map<string, ContentBlock[]>>();
// Kept outside a signal so a chatty agent does not re-render anything until it stops.
const STDERR_LINES = 8;
let stderrTail: string[] = [];

export function chatState(id: string): Signal<ChatState> {
  let s = chatStates.get(id);
  if (!s) { s = signal(emptyChat()); chatStates.set(id, s); }
  return s;
}

const edit = (id: string, f: (s: ChatState) => ChatState) => { const s = chatState(id); s.value = f(s.value); };

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

function fail(id: string | null | undefined, msg: string): void {
  if (id) edit(id, (s) => addNotice(s, msg, "error"));
  else globalError.value = msg;
}

/** Refuses with an error notice in chat `id`, or in `globalError` without one, when the agent is not up. */
function ready(id?: string | null): AcpClient | null {
  if (client && agentStatus.value.running) return client;
  fail(id, agentStatus.value.error ?? "The agent is not running.");
  return null;
}

/** A turn's end: its open steps settle and an unanswered question goes back as cancelled. */
function settle(id: string): void {
  permissions.resolve(id, { outcome: "cancelled" });
  edit(id, endTurn);
}

/**
 * Another agent's message started (or ended) a turn in one of these chats. It runs like your own:
 * Stop and Esc cancel it, and the composer waits. While your own prompt is still out, its end
 * settles the chat; and the other way round.
 */
function deliveredTurn(p: unknown): void {
  const { sessionId: id, state } = (p ?? {}) as { sessionId?: unknown; state?: unknown };
  if (typeof id !== "string" || !chatStates.has(id)) return;
  if (state === "start") {
    delivered.add(id);
    edit(id, (s) => (s.running ? s : { ...s, running: true }));
  } else if (state === "end" && delivered.delete(id) && !ownTurns.has(id)) {
    settle(id);
    notifyEvent({ kind: "done", chatId: id });
  }
}

/** Hears the agent's notifications other than session updates, such as `_localcode/agents/changed`. */
export function onAgentNotification(cb: (method: string, params: unknown) => void): void {
  notificationListeners.push(cb);
}

/** The connection while the agent runs, for state modules that talk to it themselves (skills). */
export function agentClient(): AcpClient | null {
  return client && agentStatus.value.running ? client : null;
}

function agentGone(reason?: string): void {
  agentLog.value = stderrTail;
  // The first reason stands: once the agent is down, a refused delivery only says it is not running.
  const was = agentStatus.value;
  agentStatus.value = { running: false, error: (!was.running && was.error) || reason || AGENT_STOPPED };
  for (const id of permissions.cancelAll()) edit(id, clearPermission);
  // The next process knows none of these chats; they reload on open.
  loaded.clear();
  loading.clear();
  sentFiles.clear();
  delivered.clear();
  ownTurns.clear();
  for (const s of chatStates.values()) if (s.value.running) s.value = endTurn(addNotice(s.value, STOPPED_IN_CHAT, "error"));
}

/** Starts the agent connection and loads chats, settings and models. Call once at startup. */
export async function start(): Promise<void> {
  transport = createTransport();
  const c = new AcpClient(transport);
  client = c;
  c.onUpdate((sessionId, update) => {
    if (update.sessionUpdate === "available_commands_update") chatCommands.value = new Map(chatCommands.value).set(sessionId, update.availableCommands);
    else edit(sessionId, (s) => applyUpdate(s, update));
    // Only a live turn counts: opening an old chat replays its old errors too.
    if (update.sessionUpdate === "notice" && update.code === "provider_unreachable" && chatState(sessionId).value.running) {
      serverDown.value = true;
    }
  });
  c.onNotification((method, params) => {
    if (method === "_localcode/turn") deliveredTurn(params);
    for (const cb of notificationListeners) {
      try { cb(method, params); } catch (e) { console.warn("notification listener failed:", e); }
    }
  });
  c.onPermission((req) => new Promise<PermissionOutcome>((resolve) => {
    permissions.set(req.sessionId, resolve);
    edit(req.sessionId, (s) => requestPermission(s, req));
    notifyEvent({ kind: "waiting", chatId: req.sessionId });
  }));
  transport.onStderr((l) => {
    console.warn("agent:", l);
    stderrTail = [...stderrTail.slice(1 - STDERR_LINES), l];
  });
  transport.onExit((code, reason) => {
    if (!restarting) agentGone(reason);
    // The transport's own exit for the old process carries neither a code nor a reason; anything
    // else is the backend reporting the new process. Its first reason stands, as in agentGone.
    else if (code !== null || reason) {
      restartDied = true;
      restartExit ??= reason ?? null;
    }
  });
  onAppClosing(cancelForClose);
  void initNotifications({ info: notifyInfo, open: (id) => void openChat(id) });
  await connect(c);
  booted.value = true;
  reopenAfterReload();
  // The app's own update (GitHub, src/state/update.ts), never the agent's npm check: the bundled
  // agent updates with the app. Off when the update check setting is; unknown counts as on.
  void loadDisplay();
  void initUpdates({
    autoCheck: settings.value?.settings.find((s) => s.id === "updateCheck")?.on !== false,
    // A failed update restart brought the window back with the agent stopped.
    recover: () => void restartAgent(),
  });
}

const OPEN_CHAT = "localcode.openChat";

/**
 * A reload of the page (not a new start of the app) comes back to the chat that was open. The id
 * lives in sessionStorage, which a reload keeps and a new window does not.
 */
function reopenAfterReload(): void {
  let id: string | null = null;
  try { id = sessionStorage.getItem(OPEN_CHAT); } catch { /* nothing to come back to */ }
  if (id && !activeId.value && chats.value.some((x) => x.id === id)) void openChat(id);
  activeId.subscribe((v) => {
    try {
      if (v) sessionStorage.setItem(OPEN_CHAT, v);
      else sessionStorage.removeItem(OPEN_CHAT);
    } catch { /* a reload opens no chat */ }
  });
}

async function connect(c: AcpClient): Promise<void> {
  try {
    await c.initialize();
    agentStatus.value = { running: true, error: null };
    await refresh();
    const running = await c.request<LocalcodeInfo>("_localcode/info").then((i) => i.version, () => null);
    checkVersion(running);
  } catch (e) {
    agentLog.value = stderrTail;
    // The backend's reason (a missing agent, an exit code) says more than the rejected request.
    agentStatus.value = { running: false, error: agentStatus.value.error ?? restartExit ?? errText(e) };
  }
}

const VERSION_NOTICE_SHOWN = "localcode.versionNoticeShown";
const isRelease = (v: string | null): v is string => !!v && /^\d+\.\d+\.\d+$/.test(v) && v !== "0.0.0";

// The pair behind the current notice, which markVersionNoticeShown records.
let noticePair: string | null = null;

/**
 * A mismatch is no failure: the agent still runs, so the user only hears of it once per pair of
 * versions. Once means once seen: the UI calls markVersionNoticeShown when it shows the notice.
 */
function checkVersion(running: string | null): void {
  const expected = import.meta.env.VITE_AGENT_VERSION || null;
  agentVersions.value = { running, expected };
  versionNotice.value = null;
  noticePair = null;
  // Only a real mismatch of two release versions: an unknown version, a non-release one, or 0.0.0
  // (a development stand-in such as the mock agent) says nothing.
  if (!isRelease(running) || !isRelease(expected) || running === expected) return;
  const pair = `${running} ${expected}`;
  try {
    if (localStorage.getItem(VERSION_NOTICE_SHOWN) === pair) return;
  } catch { /* without storage it shows once per start */ }
  noticePair = pair;
  versionNotice.value = `This app was built for LocalCode ${expected}, and the agent is ${running}. Some features may not work.`;
}

/** The UI showed the version notice: it does not come back for this pair of versions. */
export function markVersionNoticeShown(): void {
  if (!noticePair) return;
  try { localStorage.setItem(VERSION_NOTICE_SHOWN, noticePair); } catch { /* it shows again next start */ }
}

/** Hides the version notice; a dismissed notice was seen, so it counts as shown. */
export function dismissVersionNotice(): void {
  markVersionNoticeShown();
  versionNotice.value = null;
}

/** The configured model with an empty list, for when the server cannot say which models it has. */
function noModels(): ModelList {
  const current = models.value?.current ?? settings.value?.settings.find((s) => s.id === "model")?.value ?? "";
  return { provider: models.value?.provider ?? "", current, models: [] };
}

export async function restartAgent(): Promise<void> {
  if (!client || !transport) return start();
  restarting = true;
  stderrTail = [];
  agentLog.value = [];
  agentStatus.value = { running: false, error: null };
  for (const id of permissions.cancelAll()) edit(id, clearPermission);
  loaded.clear();
  loading.clear();
  sentFiles.clear();
  delivered.clear();
  ownTurns.clear();
  // The new process sends each chat's commands again when it opens.
  chatCommands.value = new Map();
  // Reset in place: the UI already holds these signals.
  for (const st of chatStates.values()) st.value = emptyChat(st.value.mode);
  try {
    // Lines already sent belong to the old process, and so does a failed delivery of them.
    await transport.flush();
    restartExit = null;
    restartDied = false;
    await transport.restart();
    await connect(client);
  } catch (e) {
    agentStatus.value = { running: false, error: errText(e) };
  } finally {
    restarting = false;
  }
  // It answered initialize and then ended: connect saw no error, but nothing is running.
  if (restartDied && agentStatus.value.running) agentGone(restartExit ?? undefined);
  const id = activeId.value;
  if (id && agentStatus.value.running) await loadChat(id);
}

export async function refresh(): Promise<void> {
  const c = ready();
  if (!c) return;
  try {
    const [list, st, ml, kinds] = await Promise.all([
      c.request<ChatSummary[]>("_localcode/chats/list"),
      c.request<SettingsPayload>("_localcode/settings/get"),
      c.request<ModelList>("_localcode/models/list").catch(() => null),
      c.request<AgentKindInfo[]>("_localcode/agents/kinds").catch(() => [] as AgentKindInfo[]),
    ]);
    chats.value = list;
    adoptRunning(list);
    agentKinds.value = Array.isArray(kinds) ? kinds : [];
    settings.value = st;
    models.value = ml ?? noModels();
  } catch (e) {
    globalError.value = errText(e);
  }
}

/**
 * A project chat in `cwd`, or without one a quick chat: no folder, no file or shell access. With
 * `agent`, a chat in `cwd` with that agent (Claude Code, Codex, ...), which LocalCode passes on.
 * `open` false keeps the window where it is (a chat the quick entry window asks in).
 */
export async function newChat(cwd?: string, agent?: AgentKind, open = true): Promise<string | null> {
  const c = ready();
  if (!c) return null;
  const kind: ChatKind = cwd ? "code" : "chat";
  try {
    const r = await c.request<NewSessionResult>("session/new", agent && cwd
      ? { cwd, mcpServers: [], _meta: { localcode: { agent } } }
      : cwd
        ? { cwd, mcpServers: [] }
        : { mcpServers: [], _meta: { localcode: { kind } } });
    // Its thinking switch: in the answer, or in an update that may have come before it.
    const configOptions = r.configOptions ?? chatState(r.sessionId).value.configOptions;
    chatState(r.sessionId).value = { ...emptyChat(r.modes.currentModeId), ...(configOptions ? { configOptions } : {}) };
    loaded.add(r.sessionId);
    const summary: ChatSummary = { id: r.sessionId, title: "New chat", cwd: cwd ?? "", mode: r.modes.currentModeId, kind, updatedAt: Date.now(), ...(agent ? { agent } : {}) };
    chats.value = [summary, ...chats.value];
    if (!open) return r.sessionId;
    setAreaValue(chatArea(summary));
    activeId.value = r.sessionId;
    page.value = "chat";
    return r.sessionId;
  } catch (e) {
    globalError.value = errText(e);
    return null;
  }
}

/** session/load into a clean state, since the agent replays the whole transcript as updates. */
function loadChat(id: string): Promise<void> {
  const running = loading.get(id);
  if (running) return running;
  const load = replay(id).finally(() => {
    if (loading.get(id) !== load) return;
    loading.delete(id);
    loadingChats.value = new Set(loading.keys());
  });
  loading.set(id, load);
  loadingChats.value = new Set(loading.keys());
  return load;
}

async function replay(id: string): Promise<void> {
  const summary = chats.value.find((x) => x.id === id);
  const c = ready(id);
  if (!c || !summary) return;
  chatState(id).value = emptyChat(summary.mode);
  sentFiles.delete(id);
  try {
    // A quick chat has no folder to name; the agent knows it from the chat itself.
    await c.request("session/load", { sessionId: id, ...(chatKind(summary) === "code" ? { cwd: summary.cwd } : {}), mcpServers: [] });
    loaded.add(id);
    // The replay may hold steps of a turn that was cancelled midway; nothing is running now.
    if (!chatState(id).value.running) edit(id, endTurn);
  } catch (e) {
    // Not marked loaded, so the next open tries again. A stopped agent is the banner's to tell.
    if (agentStatus.value.running) edit(id, (s) => addNotice(s, `Could not open this chat: ${errText(e)}`, "error"));
  }
}

/** The next open of `id` loads it from the agent again (its transcript changed there). */
export function reloadOnOpen(id: string): void {
  loaded.delete(id);
}

/**
 * A chat the agent made itself (a coordinator's thread, src/state/threads.ts): its updates arrive live
 * from its start, so it counts as loaded (opening it does not replay it), and the list has it at once.
 */
export function adoptChat(summary: ChatSummary): void {
  chatState(summary.id);
  loaded.add(summary.id);
  if (!chats.value.some((c) => c.id === summary.id)) chats.value = [summary, ...chats.value];
}

/** Loads chat `id` unless the agent knows it already: a chat beside the open one shows without being opened. */
export function ensureLoaded(id: string): Promise<void> {
  if (loaded.has(id) || !client || !agentStatus.value.running) return Promise.resolve();
  return loadChat(id);
}

/** Opens a chat in its own area, wherever it was picked (the palette, a link). */
export async function openChat(id: string): Promise<void> {
  const summary = chats.value.find((x) => x.id === id);
  if (summary) setAreaValue(chatArea(summary));
  activeId.value = id;
  page.value = "chat";
  if (!loaded.has(id)) await loadChat(id);
}

/** Runs before a message goes out (a chat's first message may start its branch); a returned text stops it. */
type BeforeSend = (id: string, text: string) => Promise<string | null>;
const beforeSend: BeforeSend[] = [];

/** Lets a state module act before each message goes out; what it returns stops the message and shows as an error. */
export function onBeforeSend(fn: BeforeSend): void {
  beforeSend.push(fn);
}

const STOP_TEXT: Record<string, string> = {
  max_tokens: "The turn stopped because the model ran out of tokens.",
  max_turn_requests: "The turn stopped after too many model requests.",
  refusal: "The model refused to continue.",
};

/**
 * Sends a message in the open chat. `onStart` runs once the message is really on its way, so the
 * composer keeps its draft when it is not; resolves false when the message never went out.
 */
export async function send(text: string, attachments: ContentBlock[] = [], onStart?: () => void): Promise<boolean> {
  return sendIn(activeId.value, text, attachments, onStart);
}

/** Sends a message in chat `id`, open or not (the quick entry window's chat), as `send` does. */
export async function sendIn(id: string | null, text: string, attachments: ContentBlock[] = [], onStart?: () => void): Promise<boolean> {
  if (!id || chatState(id).value.running) return false;
  const c = ready(id);
  if (!c) return false;
  if (!loaded.has(id)) await loadChat(id);
  if (!loaded.has(id) || chatState(id).value.running) return false;
  for (const fn of beforeSend) {
    const refused = await fn(id, text);
    if (refused) { edit(id, (s) => addNotice(s, refused, "error")); return false; }
  }
  if (chatState(id).value.running) return false;
  edit(id, (s) => ({ ...addUser(s, text), running: true }));
  ownTurns.add(id);
  const firstItem = chatState(id).value.items.length;
  if (attachments.length) {
    const items = chatState(id).value.items;
    let files = sentFiles.get(id);
    if (!files) { files = new Map(); sentFiles.set(id, files); }
    files.set(items[items.length - 1].id, attachments);
  }
  onStart?.();
  // The agent names a chat after its first message; show that name now rather than after the turn.
  const title = titleGuess(text);
  if (title) chats.value = chats.value.map((x) => (x.id === id && x.title === "New chat" ? { ...x, title } : x));
  try {
    const r = await c.request<PromptResult>("session/prompt", { sessionId: id, prompt: [{ type: "text", text }, ...attachments] });
    if (r.stopReason !== "cancelled") notifyEvent({ kind: "done", chatId: id });
    if (r.stopReason !== "end_turn" && r.stopReason !== "cancelled") {
      edit(id, (s) => addNotice(s, STOP_TEXT[r.stopReason] ?? `The turn ended: ${r.stopReason}.`, "info"));
    }
    const failed = chatState(id).value.items.slice(firstItem).some((i) => i.type === "notice" && i.tone === "error");
    if (r.stopReason === "end_turn" && !failed) serverDown.value = false;
  } catch (e) {
    // When the agent is gone, agentGone already left its notice in this chat.
    if (agentStatus.value.running) edit(id, (s) => addNotice(s, errText(e), "error"));
  } finally {
    ownTurns.delete(id);
    // A delivered turn the agent queued behind yours may have started already: it ends the chat's run.
    if (!delivered.has(id)) settle(id);
    chats.value = chats.value.map((x) => (x.id === id ? { ...x, updatedAt: Date.now() } : x));
    void refreshChats();
  }
  return true;
}

/**
 * Sends a message in chat `id` while its turn runs: the agent queues it and starts it once the turn
 * ends; its message shows in the chat then (state/queue.ts shows it waiting until that moment). A
 * stop leaves it waiting, paused. If nothing runs any more, it goes out as a plain message. `onStart`
 * runs once it is on its way; resolves false when it never went out.
 */
export async function queueSend(id: string, text: string, attachments: ContentBlock[] = [], onStart?: () => void): Promise<boolean> {
  if (!chatState(id).value.running) return id === activeId.value ? send(text, attachments, onStart) : false;
  const c = ready(id);
  if (!c || !loaded.has(id)) return false;
  onStart?.();
  try {
    const r = await c.request<PromptResult>("session/prompt", { sessionId: id, prompt: [{ type: "text", text }, ...attachments] });
    // Its turn's end (`_localcode/turn`) said it was done; only a stop reason worth a word is added here.
    if (r.stopReason !== "end_turn" && r.stopReason !== "cancelled") {
      edit(id, (s) => addNotice(s, STOP_TEXT[r.stopReason] ?? `The turn ended: ${r.stopReason}.`, "info"));
    }
  } catch (e) {
    if (agentStatus.value.running) edit(id, (s) => addNotice(s, errText(e), "error"));
  } finally {
    // It ran as a turn of its own (its end settled the chat), or never ran: only settle when nothing else runs.
    if (!delivered.has(id) && !ownTurns.has(id)) settle(id);
    void refreshChats();
  }
  return true;
}

const TITLE_MAX = 60;

/** The title the agent will give a chat after this first message: cut at a word when one ends late enough, like the core. */
export function titleGuess(text: string): string {
  const t = text.replace(/@\S+/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= TITLE_MAX) return t;
  const space = t.lastIndexOf(" ", TITLE_MAX);
  return `${t.slice(0, space > TITLE_MAX / 2 ? space : TITLE_MAX).trimEnd()}…`;
}

/** The files that went with a user message, for Retry. */
export function sentAttachments(chatId: string, userItemId: string): ContentBlock[] {
  return sentFiles.get(chatId)?.get(userItemId) ?? [];
}

/** A note in the open chat about something the app itself did (a file it could not attach). */
export function noteInActiveChat(text: string, tone: "info" | "error" = "info"): void {
  const id = activeId.value;
  if (id) edit(id, (s) => addNotice(s, text, tone));
}

/**
 * Turns this page did not start but the agent runs (the page reloaded while they ran): they show as
 * running, Stop cancels them, and their end comes as `_localcode/turn` end, as a delivered turn's.
 */
function adoptRunning(list: ChatSummary[]): void {
  for (const x of list) {
    if (!x.running || ownTurns.has(x.id) || chatState(x.id).value.running) continue;
    delivered.add(x.id);
    edit(x.id, (s) => ({ ...s, running: true }));
  }
}

/** Picks up titles the agent gave chats after their first prompt; keeps chats it has not listed yet. */
export async function refreshChats(): Promise<void> {
  if (!client || !agentStatus.value.running) return;
  try {
    const list = await client.request<ChatSummary[]>("_localcode/chats/list");
    const known = new Set(list.map((x) => x.id));
    chats.value = [...list, ...chats.value.filter((x) => !known.has(x.id))];
    adoptRunning(list);
  } catch { /* the sidebar keeps what it has */ }
}

/**
 * The window is closing: running turns get session/cancel (and open questions their answer)
 * before the shell closes the agent's stdin, so the agent can wind them down cleanly.
 */
export async function cancelForClose(): Promise<void> {
  const c = client;
  if (!c || !transport || !agentStatus.value.running) return;
  permissions.cancelAll();
  for (const [id, s] of chatStates) if (s.value.running) c.notify("session/cancel", { sessionId: id });
  // The answers to open questions go out a moment later; then wait until all of it is sent.
  await new Promise((r) => setTimeout(r, 0));
  await transport.flush();
}

export function cancel(): void {
  cancelIn(activeId.value);
}

/** Stops chat `id`'s turn, open or not (the quick entry window's Stop). */
export function cancelIn(id: string | null): void {
  if (!id) return;
  const c = ready(id);
  if (!c) return;
  // An unanswered permission would otherwise hold the turn open.
  permissions.resolve(id, { outcome: "cancelled" });
  edit(id, clearPermission);
  c.notify("session/cancel", { sessionId: id });
}

/**
 * Answers chat `id`'s open question from outside its chat (the overview): the whole step, and only
 * with one of the options it offered; anything else answers nothing. True when it was answered.
 */
export function answerPermissionIn(id: string, optionId: string): boolean {
  const p = chatStates.get(id)?.value.permission;
  if (!p || !p.options.some((o) => o.optionId === optionId)) return false;
  permissions.resolve(id, { outcome: "selected", optionId });
  edit(id, clearPermission);
  return true;
}

/** rejectHunks: hunks of the change the card left out (LocalCode writes only the others). */
export function answerPermission(optionId: string, rejectHunks?: number[]): void {
  const id = activeId.value;
  if (!id) return;
  permissions.resolve(id, { outcome: "selected", optionId, ...(rejectHunks?.length ? { rejectHunks } : {}) });
  edit(id, clearPermission);
}

export async function setMode(mode: ChatMode): Promise<void> {
  const id = activeId.value;
  if (!id) return;
  const c = ready(id);
  if (!c) return;
  try { await c.request("session/set_mode", { sessionId: id, modeId: mode }); } catch (e) {
    edit(id, (s) => addNotice(s, errText(e), "error"));
  }
}

/**
 * One of chat `id`'s config options (thinking on or off). Beside other chats each column sets its
 * own chat's, so the id comes from the column, not from the open chat.
 */
export async function setConfigOption(id: string, configId: string, value: string): Promise<void> {
  const c = ready(id);
  if (!c) return;
  try {
    const r = await c.request<{ configOptions?: ConfigOption[] }>("session/set_config_option", { sessionId: id, configId, value });
    if (Array.isArray(r?.configOptions)) edit(id, (s) => ({ ...s, configOptions: r.configOptions }));
  } catch (e) {
    edit(id, (s) => addNotice(s, errText(e), "error"));
  }
}

/** The agent takes the model through its own method (settings/set refuses `model`). */
export async function setModel(model: string): Promise<void> {
  const c = ready();
  if (!c) return;
  try {
    models.value = await c.request<ModelList>("_localcode/models/set", { model });
    settings.value = await c.request<SettingsPayload>("_localcode/settings/get");
  } catch (e) {
    globalError.value = errText(e);
  }
}

/** Asks the server for its models again (it may have started since). */
export async function reloadModels(): Promise<void> {
  if (!client || !agentStatus.value.running) return;
  try { models.value = await client.request<ModelList>("_localcode/models/list"); } catch { models.value = noModels(); }
}

/** Stores one setting through the agent, which writes config.json; resolves with an error message or null. */
export async function setSetting(id: string, value: unknown): Promise<string | null> {
  if (!client || !agentStatus.value.running) return agentStatus.value.error ?? "The agent is not running.";
  try {
    settings.value = await client.request<SettingsPayload>("_localcode/settings/set", { id, value });
  } catch (e) {
    return errText(e);
  }
  // Another server or address has other models, and the old one being down says nothing about it.
  if (id === "provider" || id === "url") {
    serverDown.value = false;
    void reloadModels();
  }
  return null;
}

export async function deleteChat(id: string): Promise<void> {
  const c = ready();
  if (!c) return;
  try {
    await c.request("_localcode/chats/delete", { id });
  } catch (e) {
    globalError.value = errText(e);
    return;
  }
  permissions.resolve(id, { outcome: "cancelled" });
  chats.value = chats.value.filter((x) => x.id !== id);
  chatStates.delete(id);
  if (chatCommands.value.has(id)) { const left = new Map(chatCommands.value); left.delete(id); chatCommands.value = left; }
  loaded.delete(id);
  loading.delete(id);
  sentFiles.delete(id);
  delivered.delete(id);
  if (activeId.value === id) activeId.value = null;
}

export async function renameChat(id: string, title: string): Promise<void> {
  const c = ready();
  if (!c) return;
  try {
    await c.request("_localcode/chats/rename", { id, title });
    chats.value = chats.value.map((x) => (x.id === id ? { ...x, title } : x));
  } catch (e) {
    globalError.value = errText(e);
  }
}

/** Paths in `cwd` matching `query`, best first; empty when the agent cannot answer. */
export async function completeFiles(cwd: string, query: string): Promise<string[]> {
  if (!client || !agentStatus.value.running) return [];
  try { return await client.request<string[]>("_localcode/fs/complete", { cwd, query }); } catch { return []; }
}

/** What a notification may name for a chat: its title, and the agent in a chat with another agent. */
function notifyInfo(id: string): ChatInfo {
  const chat = chats.value.find((x) => x.id === id);
  return { title: chat?.title ?? "", ...(chat?.agent ? { agent: AGENT_NAMES[chat.agent] ?? chat.agent } : {}) };
}

// ── Rewind ───────────────────────────────────────────────────────────────────

/** What going back to before your message number `turn` would do to the files; a sentence when the agent refuses. */
export async function previewRewind(id: string, turn: number): Promise<RewindPreview | string> {
  const c = ready(id);
  if (!c) return agentStatus.value.error ?? "The agent is not running.";
  try {
    return await c.request<RewindPreview>("_localcode/rewind", { sessionId: id, turn, mode: "all", dryRun: true });
  } catch (e) {
    return errText(e);
  }
}

/**
 * Back to before your message number `turn` (`ownTurn`): the chat (that message and everything
 * after it go, and it comes back to the composer with its files), the files, or both.
 * `overwrite`: files changed since the agent did go back too, once the user was shown them.
 * `until`: the view's leaving turns; the chat is cut once they are gone. Resolves the agent's
 * result, or a sentence when it refused (nothing changed then).
 */
export async function rewindTo(id: string, turn: number, mode: RewindMode, overwrite: boolean, until?: Promise<unknown>): Promise<RewindResult | string> {
  if (chatState(id).value.running) return "Stop the running task first.";
  const c = ready(id);
  if (!c) return agentStatus.value.error ?? "The agent is not running.";
  let r: RewindResult;
  try {
    r = await c.request<RewindResult>("_localcode/rewind", { sessionId: id, turn, mode, overwrite });
  } catch (e) {
    return errText(e);
  }
  if (mode !== "files") {
    await until;
    const before = chatState(id).value.items;
    let n = 0;
    const user = before.find((it): it is Extract<typeof it, { type: "user" }> => it.type === "user" && it.from === undefined && n++ === turn);
    const files = user ? sentAttachments(id, user.id) : [];
    edit(id, (s) => cutAtOwnTurn(s, turn));
    // Item ids are positions: the ones that went may come again for new messages.
    const kept = new Set(chatState(id).value.items.map((it) => it.id));
    const sent = sentFiles.get(id);
    if (sent) for (const key of [...sent.keys()]) if (!kept.has(key)) sent.delete(key);
    fillComposer(id, user?.text ?? r.text, files);
    chats.value = chats.value.map((x) => (x.id === id ? { ...x, updatedAt: Date.now() } : x));
  }
  return r;
}
