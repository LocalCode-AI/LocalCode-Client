import type { ContentBlock } from "../acp/types";
import { noteInActiveChat } from "../state/app";

export const inTauri = () => "__TAURI_INTERNALS__" in window;

const MAX_INLINE = 1024 * 1024;

export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** `C:\a b\c.ts` → `file:///C:/a%20b/c.ts`, `/home/x` → `file:///home/x`. */
export function fileUri(path: string): string {
  const p = path.replace(/\\/g, "/");
  return "file://" + encodeURI(p.startsWith("/") ? p : `/${p}`).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

export const linkBlock = (path: string): ContentBlock => ({ type: "resource_link", uri: fileUri(path), name: baseName(path) });

/** The folder dialog in the app; a plain prompt in the dev browser, which has no file system access. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (inTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ directory: true, multiple: false, defaultPath, title: "Choose a folder for the new chat" });
    return typeof r === "string" ? r : null;
  }
  const r = window.prompt("Folder for the new chat", defaultPath ?? "");
  return r?.trim() || null;
}

/** Paths from the file dialog as links, or, in the dev browser, the picked files' contents. */
export async function pickFiles(): Promise<ContentBlock[]> {
  if (inTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ multiple: true, directory: false, title: "Attach files" });
    const paths = Array.isArray(r) ? r : typeof r === "string" ? [r] : [];
    return paths.map(linkBlock);
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => void browserFiles([...(input.files ?? [])]).then(resolve);
    input.click();
  });
}

/** Browser `File`s have no path, so their contents travel along instead. */
export async function browserFiles(files: File[]): Promise<ContentBlock[]> {
  const out: ContentBlock[] = [];
  for (const f of files) {
    if (f.size > MAX_INLINE) {
      noteInActiveChat(`${f.name} was not attached because it is over 1 MB.`);
      continue;
    }
    const uri = fileUri(f.name);
    if (f.type.startsWith("image/")) {
      const data = await new Promise<string>((res) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ""));
        r.readAsDataURL(f);
      });
      out.push({ type: "image", data, mimeType: f.type, uri });
    } else {
      out.push({ type: "resource", resource: { uri, text: await f.text(), mimeType: f.type || "text/plain" } });
    }
  }
  return out;
}
