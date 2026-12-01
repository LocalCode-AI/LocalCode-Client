import { olderVersion, type Demo, type Info, type Mode, type PhaseEvent } from "./flow";

// What the window asks of the computer. The real one is the setup's Rust side (lib.rs); the preview
// plays the same answers on a clock and never reaches it, so it cannot install, close or write.

export interface InstallRequest { mode: Mode; dir: string; desktopShortcut: boolean }

export interface Backend {
  info(): Promise<Info>;
  /** A folder picked in the dialog, made into `<folder>\LocalCode`; null when cancelled. */
  chooseDir(current: string): Promise<string | null>;
  appRunning(dir: string): Promise<boolean>;
  closeApp(dir: string): Promise<void>;
  install(req: InstallRequest, onPhase: (e: PhaseEvent) => void): Promise<void>;
  launch(dir: string): Promise<void>;
  quit(): Promise<void>;
  minimize(): Promise<void>;
}

export const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const invoke = <T>(cmd: string, args?: Record<string, unknown>) =>
  import("@tauri-apps/api/core").then((m) => m.invoke<T>(cmd, args));
const currentWindow = () => import("@tauri-apps/api/window").then((m) => m.getCurrentWindow());

export function tauriBackend(): Backend {
  return {
    info: () => invoke<Info>("setup_info"),
    async chooseDir(current) {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ directory: true, multiple: false, defaultPath: current, title: "Choose where LocalCode goes" });
      if (typeof picked !== "string") return null;
      return invoke<string>("check_dir", { dir: picked });
    },
    appRunning: (dir) => invoke<boolean>("app_running", { dir }),
    closeApp: (dir) => invoke<void>("close_app", { dir }),
    async install(request, onPhase) {
      const { listen } = await import("@tauri-apps/api/event");
      const stop = await listen<PhaseEvent>("setup://phase", (e) => onPhase(e.payload));
      try {
        await invoke<void>("install", { request });
      } finally {
        stop();
      }
    },
    launch: (dir) => invoke<void>("launch_app", { dir }),
    quit: () => invoke<void>("quit"),
    minimize: () => currentWindow().then((w) => w.minimize()),
  };
}

/** How long each phase of the preview takes, in ms: about what a real install takes. */
export const DEMO_TIMES = { prepare: 1100, copy: 3200, shortcuts: 900, done: 900, close: 1600 } as const;

type Wait = (ms: number) => Promise<void>;
const sleep: Wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The preview: `kind` "install" is a first install, "update" an update over an older version that
 * is still open. `base` gives the version and the folder, and the window's own buttons where there
 * is a window; nothing else of it is used.
 */
export function demoBackend(kind: Demo, base: Info, window: Pick<Backend, "quit" | "minimize">, wait: Wait = sleep): Backend {
  let open = kind === "update";
  const info: Info = {
    ...base,
    demo: kind,
    payload: true,
    existing: kind === "update" ? { version: olderVersion(base.version), dir: base.defaultDir } : null,
  };
  return {
    info: async () => info,
    // A preview keeps the folder it shows.
    chooseDir: async () => null,
    appRunning: async () => open,
    async closeApp() {
      await wait(DEMO_TIMES.close);
      open = false;
    },
    async install(_req, onPhase) {
      for (const phase of ["prepare", "copy", "shortcuts", "done"] as const) {
        onPhase({ phase, state: "running" });
        await wait(DEMO_TIMES[phase]);
        onPhase({ phase, state: "done" });
      }
    },
    launch: async () => {},
    quit: () => window.quit(),
    minimize: () => window.minimize(),
  };
}

/** Outside the setup's window (a browser, for a look at it): the preview with this version. */
export function browserInfo(version: string): Info {
  return {
    demo: "install",
    version,
    payload: false,
    existing: null,
    defaultDir: "C:\\Users\\you\\AppData\\Local\\LocalCode",
    home: "C:\\Users\\you",
  };
}

/** The backend for this start: the real one, or the preview the setup (or the page's ?demo=) asks for. */
export async function pickBackend(version: string): Promise<{ backend: Backend; info: Info }> {
  if (inTauri()) {
    const real = tauriBackend();
    const info = await real.info();
    if (!info.demo) return { backend: real, info };
    const backend = demoBackend(info.demo, info, real);
    return { backend, info: await backend.info() };
  }
  const kind: Demo = new URLSearchParams(location.search).get("demo") === "update" ? "update" : "install";
  const backend = demoBackend(kind, browserInfo(version), { quit: async () => {}, minimize: async () => {} });
  return { backend, info: await backend.info() };
}
