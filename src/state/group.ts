import type { ChatKind, ChatSummary } from "../acp/types";

/** A heading in the sidebar's list: a folder (Code) or a span of days (Chat). `title` is its tooltip. */
export interface ChatGroup { key: string; name: string; title?: string; chats: ChatSummary[] }

const folderName = (cwd: string) => cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;

/** A chat's area. Older agents send no kind: their chats are all code chats. */
export const chatKind = (c: ChatSummary): ChatKind => (c.kind === "chat" ? "chat" : "code");

const newestFirst = (chats: ChatSummary[]) => [...chats].sort((a, b) => b.updatedAt - a.updatedAt);

/** Chats by folder; folders and the chats inside are newest first. `openCwd` gets an empty group when it has no chats yet. */
export function groupChats(chats: ChatSummary[], openCwd?: string): ChatGroup[] {
  const map = new Map<string, ChatSummary[]>();
  // Inserting newest first means the Map's order is already newest group first.
  for (const c of newestFirst(chats)) {
    const list = map.get(c.cwd);
    if (list) list.push(c); else map.set(c.cwd, [c]);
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

/** The sidebar's list for one area: quick chats by date, project chats by folder. */
export function areaGroups(chats: ChatSummary[], area: ChatKind, now = Date.now()): ChatGroup[] {
  const own = chats.filter((c) => chatKind(c) === area);
  return area === "chat" ? groupByDate(own, now) : groupChats(own);
}
