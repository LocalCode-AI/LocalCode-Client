import { FILE_MAX, themeFile, themeFileName, type CustomTheme } from "../state/customThemes";
import { inTauri } from "./files";

// Theme files in and out. In the app the shell runs both dialogs (src-tauri/src/themes.rs), so no
// path comes from the webview; the dev browser downloads and uses a file input instead.

export type FileResult = { ok: true; path?: string; text?: string } | { ok: false; error: string } | null;

const message = (e: unknown, fallback: string) => (typeof e === "string" && e ? e : fallback);

/** Saves a theme as JSON. null: the dialog was cancelled. */
export async function exportThemeFile(t: CustomTheme): Promise<FileResult> {
  const name = themeFileName(t.name);
  const contents = themeFile(t);
  if (!inTauri()) {
    download(name, contents);
    return { ok: true };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await invoke<string | null>("save_theme", { defaultName: name, contents });
    return path ? { ok: true, path } : null;
  } catch (e) {
    return { ok: false, error: message(e, "Could not save the theme.") };
  }
}

/** A theme file's text, picked by you. null: the dialog was cancelled. */
export async function pickThemeFile(): Promise<FileResult> {
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const text = await invoke<string | null>("open_theme");
      return text === null ? null : { ok: true, text };
    } catch (e) {
      return { ok: false, error: message(e, "Could not open the theme.") };
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (f.size > FILE_MAX) return resolve({ ok: false, error: `${f.name} is too big to be a theme.` });
      f.text().then((text) => resolve({ ok: true, text }), () => resolve({ ok: false, error: `Could not read ${f.name}.` }));
    };
    input.click();
  });
}

function download(name: string, contents: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
