import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";

/** How the quick window reaches the main window and the shell: Tauri in the app, a fake in tests. */
export interface QuickPort {
  /** Hears an event; the returned function stops it. */
  on(event: string, cb: (payload: unknown) => void): () => void;
  /** To the main window. */
  toMain(event: string, payload?: unknown): void;
  /** One of the shell's quick_* commands (src-tauri/src/quick.rs). */
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

export function tauriPort(): QuickPort {
  return {
    on(event, cb) {
      const off = listen(event, (e) => cb(e.payload));
      return () => void off.then((f) => f());
    },
    toMain(event, payload) { void emitTo("main", event, payload ?? null).catch(() => { /* the main window is reloading */ }); },
    invoke: (cmd, args) => invoke(cmd, args),
  };
}
