import type { AgentKind, Area, ChatKind, ChatSummary } from "../acp/types";

/** A heading in the sidebar's list: a folder (Code) or a span of days (Chat). `title` is its tooltip. */
export interface ChatGroup { key: string; name: string; title?: string; chats: ChatSummary[] }

const folderName = (cwd: string) => cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;

/** The project folder a chat belongs to: for a chat on a branch of its own, the one its worktree came from. */
export const projectOf = (c: ChatSummary): string => c.worktree?.project ?? c.cwd;

/** A chat's area. Older agents send no kind: their chats are all code chats. */
export const chatKind = (c: ChatSummary): ChatKind => (c.kind === "chat" ? "chat" : "code");

/** The area a chat is listed in: chats with other agents have their own. */
export const chatArea = (c: ChatSummary): Area => (c.agent ? "agents" : chatKind(c));

/** The order of the agents in the Agents area. */
export const AGENT_ORDER: AgentKind[] = ["claude", "codex", "gemini", "opencode"];

/** Fallback names, for before the agent listed its kinds. */
export const AGENT_NAMES: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", opencode: "opencode" };

const newestFirst = (chats: ChatSummary[]) => [...chats].sort((a, b) => b.updatedAt - a.updatedAt);

/** Chats by folder; folders and the chats inside are newest first. `openCwd` gets an empty group when it has no chats yet. */
export function groupChats(chats: ChatSummary[], openCwd?: string): ChatGroup[] {
  const map = new Map<string, ChatSummary[]>();
  // Inserting newest first means the Map's order is already newest group first.
  for (const c of newestFirst(chats)) {
    // A chat on a branch of its own belongs to the project its worktree came from.
    const folder = projectOf(c);
    const list = map.get(folder);
    if (list) list.push(c); else map.set(folder, [c]);
  }
  const groups = [...map].map(([cwd, list]) => ({ key: cwd, name: folderName(cwd), title: cwd, chats: list }));
  if (openCwd && !map.has(openCwd)) groups.unshift({ key: openCwd, name: folderName(openCwd), title: openCwd, chats: [] });
  return groups;
}

/** Chats by when they last changed, in calendar days of local time (the 7 days count today); empty spans are left out. */
export function groupByDate(chats: ChatSummary[], now = Date.now()): ChatGroup[] {
  const d = new Date(now);
  // Built from the date's parts, so a day is a calendar day even across a clock change.
  const day = (back: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  const spans: Array<[string, number]> = [["Today", day(0)], ["Yesterday", day(1)], ["Previous 7 days", day(7)], ["Older", -Infinity]];
  const groups: ChatGroup[] = spans.map(([name]) => ({ key: name, name, chats: [] }));
  for (const c of newestFirst(chats)) groups[spans.findIndex(([, from]) => c.updatedAt >= from)].chats.push(c);
  return groups.filter((g) => g.chats.length);
}

/** Chats with other agents by agent, in AGENT_ORDER; `keep` agents get a group even with no chats. */
export function groupByAgent(chats: ChatSummary[], keep: readonly AgentKind[] = []): ChatGroup[] {
  const sorted = newestFirst(chats);
  return AGENT_ORDER
    .map((kind) => ({ key: kind, name: AGENT_NAMES[kind], chats: sorted.filter((c) => c.agent === kind) }))
    .filter((g) => g.chats.length || keep.includes(g.key as AgentKind));
}

/**
 * The pinned chats of one area as the sidebar's "Pinned" group, in pin order (null when there are
 * none), and the list without any pinned chat, so none is shown twice.
 */
export function splitPinned(chats: ChatSummary[], area: Area, pinned: readonly string[]): { group: ChatGroup | null; rest: ChatSummary[] } {
  const ids = new Set(pinned);
  const byId = new Map(chats.filter((c) => ids.has(c.id)).map((c) => [c.id, c]));
  const own = pinned.map((id) => byId.get(id)).filter((c): c is ChatSummary => !!c && chatArea(c) === area);
  return { group: own.length ? { key: "pinned", name: "Pinned", chats: own } : null, rest: chats.filter((c) => !ids.has(c.id)) };
}

/** The sidebar's list for one area: quick chats by date, project chats by folder, other agents' chats by agent. */
export function areaGroups(chats: ChatSummary[], area: Area, now = Date.now(), keep: readonly AgentKind[] = []): ChatGroup[] {
  const own = chats.filter((c) => chatArea(c) === area);
  return area === "chat" ? groupByDate(own, now) : area === "agents" ? groupByAgent(own, keep) : groupChats(own);
}
