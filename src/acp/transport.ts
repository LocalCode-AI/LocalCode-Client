import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * One agent process, as lines: whatever is sent is one line on its stdin.
 * `exit` means every line not yet answered is lost; send again only after
 * `restart()` resolves. An exit may carry the backend's reason as a sentence
 * ("Could not find the LocalCode agent. ..."), for the banner.
 */
export interface Transport {
  send(line: string): void;
  onLine(cb: (l: string) => void): void;
  onStderr(cb: (l: string) => void): void;
  onExit(cb: (code: number | null, reason?: string) => void): void;
  restart(): Promise<void>;
  /** Resolves once every line sent before it has reached the process (or the process is gone). */
  flush(): Promise<void>;
}

/** What a backend reports about its agent process. */
export interface AgentEvents {
  line(l: string): void;
  stderr(l: string): void;
  exit(code: number | null, reason?: string): void;
}

/** The process-specific half of a transport: Tauri commands or the dev bridge. */
export interface Backend {
  /** Resolves once events flow, so nothing sent can be answered unheard. */
  ready: Promise<void>;
  deliver(line: string): Promise<unknown>;
  /** Stop the agent and start a new one. */
  restart(): Promise<unknown>;
}

interface AgentStatus { running: boolean; error: string | null }

export function createTransport(): Transport {
  if ("__TAURI_INTERNALS__" in window) return lineTransport(tauriBackend);
  return lineTransport((ev) => bridgeBackend(ev, import.meta.env.VITE_BRIDGE_URL ?? "http://127.0.0.1:7345"));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Job = { line: string } | { restart: () => void; fail: (e: unknown) => void } | { flushed: () => void };

/**
 * Sends and restarts run one after another through one queue: separate invokes
 * or fetches may otherwise arrive out of order (a cancel overtaking its prompt,
 * a line reaching the new process before its initialize).
 */
export function lineTransport(connect: (ev: AgentEvents) => Backend): Transport {
  const lineCbs: Array<(l: string) => void> = [];
  const stderrCbs: Array<(l: string) => void> = [];
  const exitCbs: Array<(code: number | null, reason?: string) => void> = [];
  const fire = <T, R>(cbs: Array<(v: T, r?: R) => void>, v: T, r?: R) => {
    for (const cb of cbs) { try { cb(v, r); } catch (e) { console.warn("transport listener failed:", e); } }
  };
  const jobs: Job[] = [];
  let pumping = false;

  const exit = (code: number | null, reason?: string) => {
    // Queued lines were meant for the process that just ended; their requests
    // are rejected by the exit, so they must not reach a later process.
    for (let i = jobs.length - 1; i >= 0; i--) if ("line" in jobs[i]) jobs.splice(i, 1);
    fire(exitCbs, code, reason);
  };

  const backend = connect({
    line: (l) => fire(lineCbs, l),
    stderr: (l) => fire(stderrCbs, l),
    exit,
  });

  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      await backend.ready;
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if ("line" in job) {
          try { await backend.deliver(job.line); } catch (e) {
            // Nothing will answer this line, so report the agent as gone (why goes with the exit,
            // not into the agent's stderr).
            exit(null, message(e));
          }
        } else if ("flushed" in job) {
          job.flushed();
        } else {
          // The old process and everything it owed are gone from here on.
          exit(null);
          try { await backend.restart(); job.restart(); } catch (e) { job.fail(e); }
        }
      }
    } catch (e) {
      console.warn("agent transport failed:", e);
    } finally {
      pumping = false;
    }
  };

  return {
    send(line) { jobs.push({ line }); void pump(); },
    onLine: (cb) => { lineCbs.push(cb); },
    onStderr: (cb) => { stderrCbs.push(cb); },
    onExit: (cb) => { exitCbs.push(cb); },
    restart() {
      return new Promise<void>((resolve, reject) => {
        jobs.push({ restart: resolve, fail: reject });
        void pump();
      });
    },
    flush() {
      return new Promise<void>((resolve) => {
        jobs.push({ flushed: resolve });
        void pump();
      });
    },
  };
}

/**
 * In the app: when the window closes, the shell hides it and asks for `run` (cancels for running
 * turns) before it closes the agent's stdin; it waits only a moment, so `run` must be quick.
 */
export function onAppClosing(run: () => Promise<void>): void {
  if (!("__TAURI_INTERNALS__" in window)) return;
  void listen("app://closing", async () => {
    try { await run(); } catch (e) { console.warn("closing:", e); }
    await invoke("closing_ready").catch(() => {});
  });
}

function tauriBackend(ev: AgentEvents): Backend {
  const ready = Promise.all([
    listen<string>("agent://line", (e) => ev.line(e.payload)),
    listen<string>("agent://stderr", (e) => ev.stderr(e.payload)),
    listen<{ code: number | null; error?: string | null }>("agent://exit", (e) => ev.exit(e.payload.code, e.payload.error ?? undefined)),
  ]).then(() => {});
  // The agent may have failed to start, or died, before these listeners existed.
  ready
    .then(() => invoke<AgentStatus>("agent_status"))
    .then((s) => {
      if (!s.running) ev.exit(null, s.error ?? undefined);
    })
    .catch((e) => console.warn("agent_status failed:", e));
  return {
    ready,
    deliver: (line) => invoke("agent_send", { line }),
    restart: () => invoke("agent_restart"),
  };
}

function bridgeBackend(ev: AgentEvents, base: string): Backend {
  const events = new EventSource(`${base}/events`);
  let everOpen = false;
  let down = false;
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => { markReady = resolve; });
  events.addEventListener("open", () => { everOpen = true; down = false; markReady(); });
  // A page that is going away (a reload) loses its connection on purpose: that is no agent outage,
  // and reporting one would make this page answer its open questions as cancelled on its way out.
  let leaving = false;
  // beforeunload comes first: a navigation can drop the stream before pagehide fires.
  const leave = () => { leaving = true; events.close(); };
  addEventListener("beforeunload", leave);
  addEventListener("pagehide", leave);
  events.addEventListener("error", () => {
    if (leaving) return;
    // EventSource keeps retrying by itself; report each outage once.
    if (down) return;
    down = true;
    ev.exit(null, everOpen
      ? "Lost the connection to the dev bridge."
      : `Cannot reach the dev bridge at ${base}. Start it with npm run bridge.`);
  });
  events.addEventListener("line", (e) => ev.line((e as MessageEvent<string>).data));
  events.addEventListener("stderr", (e) => ev.stderr((e as MessageEvent<string>).data));
  events.addEventListener("exit", (e) => {
    let code: number | null = null;
    let reason: string | undefined;
    try {
      const data = JSON.parse((e as MessageEvent<string>).data);
      code = data.code ?? null;
      reason = data.error ?? undefined;
    } catch { /* keep null */ }
    ev.exit(code, reason);
  });
  const post = async (path: string, body?: string) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body });
    if (!res.ok) throw new Error((await res.text()) || `${path} failed with HTTP ${res.status}`);
  };
  return {
    ready,
    deliver: (line) => post("/send", line),
    restart: () => post("/restart"),
  };
}
