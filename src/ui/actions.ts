import type { AgentKind, Area } from "../acp/types";
import { activeId, agentKinds, chats, chatState, globalError, loadingChats, newChat, openChat, page } from "../state/app";
import { AGENT_ORDER, chatArea, chatKind, projectOf } from "../state/group";
import { area, focusComposer, lastFolder, rememberFolder, setAreaValue, showNote } from "../state/ui";
import { expectAreaSwitch, playAreaSwitch } from "./chatSwitch";
import { baseName, inTauri, pickFolder } from "./files";

/**
 * New chat in the area on screen: a quick chat opens at once, a project chat asks for its folder, and
 * in Agents a chat with the agent last used there asks for its folder.
 */
export function startNewChat(): Promise<void> {
  if (area.value === "agents") return startAgentChat(currentAgent());
  return area.value === "chat" ? startQuickChat() : startProjectChat();
}

/** The project folder of the newest project chat, where a folder picker starts when none was used yet. */
function newestProject(): string | undefined {
  const c = chats.value.find((x) => chatKind(x) === "code");
  return c ? projectOf(c) : undefined;
}

const LAST_AGENT = "localcode.lastAgent";

/** The agent of the open chat, else the one used last, else the first one installed. */
export function currentAgent(): AgentKind {
  const open = chats.value.find((c) => c.id === activeId.value);
  if (open?.agent) return open.agent;
  try {
    const last = localStorage.getItem(LAST_AGENT);
    if (AGENT_ORDER.includes(last as AgentKind)) return last as AgentKind;
  } catch { /* none kept */ }
  return agentKinds.value.find((k) => k.available)?.kind ?? "claude";
}

/** Asks for a folder and opens a chat with `agent` there. */
export async function startAgentChat(agent: AgentKind, cwd?: string): Promise<void> {
  const info = agentKinds.value.find((k) => k.kind === agent);
  if (info && !info.available) {
    showNote(`${info.title} is not installed. ${info.setup}`);
    return;
  }
  const folder = cwd ?? (await pickFolder(lastFolder() ?? newestProject()));
  if (!folder) return;
  rememberFolder(folder);
  try { localStorage.setItem(LAST_AGENT, agent); } catch { /* not kept */ }
  await newChat(folder, agent);
}

/** A quick chat, no folder and no dialog. The open one is kept while it is still empty. */
export async function startQuickChat(): Promise<void> {
  const open = chats.value.find((c) => c.id === activeId.value);
  if (open && chatKind(open) === "chat" && !loadingChats.value.has(open.id)) {
    const st = chatState(open.id).value;
    if (st.items.length === 0 && !st.running) {
      setAreaValue("chat");
      page.value = "chat";
      focusComposer.value++;
      return;
    }
  }
  await newChat();
}

/** Asks for a folder (starting at the last one used) and opens a new project chat there. */
export async function startProjectChat(cwd?: string): Promise<void> {
  const folder = cwd ?? (await pickFolder(lastFolder() ?? newestProject()));
  if (!folder) return;
  rememberFolder(folder);
  await newChat(folder);
}

// The chat each area showed last, however it was opened, so coming back to an area brings it back.
const lastInArea: Record<Area, string | null> = { chat: null, code: null, agents: null };
activeId.subscribe((id) => {
  const open = id ? chats.peek().find((c) => c.id === id) : undefined;
  if (open) lastInArea[chatArea(open)] = open.id;
});

/** Where the areas lie, top to bottom: Chat, Code, Agents. */
export const AREA_ORDER: Area[] = ["chat", "code", "agents"];

/**
 * Shows the other area: its list in the sidebar and, in the main view, the chat it showed last (or
 * none). Chats keep running and keep their state; only what is on screen changes.
 */
export function switchArea(next: Area): void {
  if (next === area.value) return;
  const back = chats.value.find((c) => c.id === lastInArea[next] && chatArea(c) === next)?.id ?? null;
  // The areas lie Chat, Code, Agents from the top: going down the list, the view moves up. With no
  // chat open in either area, the empty views switch in place.
  const way = AREA_ORDER.indexOf(next) > AREA_ORDER.indexOf(area.value) ? 1 : -1;
  if (back !== activeId.value) expectAreaSwitch(way); else playAreaSwitch(way);
  setAreaValue(next);
  // Through openChat, so a chat the agent does not know (after a restart) loads again.
  if (back) void openChat(back);
  else { activeId.value = null; page.value = "chat"; }
}

/** False when the clipboard refused the text (no permission, window not focused). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// A path takes longer to read than "Copied".
const SAVED_NOTE_MS = 4000;

/**
 * A chat as Markdown, the open one unless `id` names another (the sidebar's row menu), saved where
 * the user picks (in the dev browser: a download).
 */
export async function exportChat(id: string | null = activeId.value): Promise<void> {
  const summary = chats.value.find((c) => c.id === id);
  if (!id || !summary) return;
  // A chat not opened since the start has no transcript here yet: opening it loads it.
  if (id !== activeId.value && chatState(id).value.items.length === 0) await openChat(id);
  const parts: string[] = [`# ${summary.title}`, "", ...(chatKind(summary) === "code" ? [`Folder: ${projectOf(summary)}`, ...(summary.worktree ? [`Branch: ${summary.worktree.branch}`] : []), ""] : [])];
  for (const it of chatState(id).value.items) {
    if (it.type === "user") parts.push(`## You`, "", it.text, "");
    else if (it.type === "steer") parts.push(`**You, steering:** ${it.text}`, "");
    else if (it.type === "assistant" && it.text.trim()) parts.push(`## LocalCode`, "", it.text, "");
    else if (it.type === "tool") parts.push(`- ${it.title} (${it.status.replace("_", " ")})`, "");
    else if (it.type === "notice") parts.push(`> ${it.text}`, "");
  }
  const contents = parts.join("\n");
  const name = `${summary.title.replace(/[\/:*?"<>|]+/g, " ").trim() || baseName(summary.cwd) || "Chat"}.md`;
  if (!inTauri()) return download(name, contents);
  try {
    // The shell runs the save dialog itself, so no path ever comes from the webview.
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await invoke<string | null>("save_markdown", { defaultName: name, contents });
    if (path) showNote(`Saved to ${path}`, SAVED_NOTE_MS);
  } catch (e) {
    // save_markdown answers with a sentence that names the file.
    globalError.value = typeof e === "string" ? e : "Could not save the chat.";
  }
}

/** The dev browser has no file system access, so the chat goes through a download. */
function download(name: string, contents: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contents], { type: "text/markdown" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
