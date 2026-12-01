import type { ChatKind } from "../acp/types";
import { activeId, chats, chatState, globalError, loadingChats, newChat, openChat, page } from "../state/app";
import { chatKind } from "../state/group";
import { area, focusComposer, lastFolder, rememberFolder, setAreaValue, showNote } from "../state/ui";
import { expectAreaSwitch, playAreaSwitch } from "./chatSwitch";
import { baseName, inTauri, pickFolder } from "./files";

/** New chat in the area on screen: a quick chat opens at once, a project chat asks for its folder. */
export function startNewChat(): Promise<void> {
  return area.value === "chat" ? startQuickChat() : startProjectChat();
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
  const folder = cwd ?? (await pickFolder(lastFolder() ?? chats.value.find((c) => chatKind(c) === "code")?.cwd));
  if (!folder) return;
  rememberFolder(folder);
  await newChat(folder);
}

// The chat each area showed last, however it was opened, so coming back to an area brings it back.
const lastInArea: Record<ChatKind, string | null> = { chat: null, code: null };
activeId.subscribe((id) => {
  const open = id ? chats.peek().find((c) => c.id === id) : undefined;
  if (open) lastInArea[chatKind(open)] = open.id;
});

/**
 * Shows the other area: its list in the sidebar and, in the main view, the chat it showed last (or
 * none). Chats keep running and keep their state; only what is on screen changes.
 */
export function switchArea(next: ChatKind): void {
  if (next === area.value) return;
  const back = chats.value.find((c) => c.id === lastInArea[next] && chatKind(c) === next)?.id ?? null;
  // Code lies below Chat: going to Code, the view moves up. With no chat open in either area, the
  // empty views switch in place.
  const way = next === "code" ? 1 : -1;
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

/** The open chat as Markdown, saved where the user picks (in the dev browser: a download). */
export async function exportChat(): Promise<void> {
  const id = activeId.value;
  const summary = chats.value.find((c) => c.id === id);
  if (!id || !summary) return;
  const parts: string[] = [`# ${summary.title}`, "", ...(chatKind(summary) === "code" ? [`Folder: ${summary.cwd}`, ""] : [])];
  for (const it of chatState(id).value.items) {
    if (it.type === "user") parts.push(`## You`, "", it.text, "");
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
