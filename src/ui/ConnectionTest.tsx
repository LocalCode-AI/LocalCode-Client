import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { agentClient } from "../state/app";

// "Test connection" under the server's address: asks every server LocalCode uses (the address and
// the more servers) whether it answers, how fast, and whether it has the model, each on a row with a
// knot like the MCP servers'. Nothing is sent to the model.

export interface ServerTest { url: string; ok: boolean; ms: number; models: number; hasModel: boolean }
export interface ConnectionReport { provider: string; model: string; servers: ServerTest[] }

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

/** One server's line: what works, or what to do. */
export function serverLine(s: ServerTest, r: Pick<ConnectionReport, "provider" | "model">): string {
  if (!s.ok) {
    return r.provider === "ollama"
      ? "Not reachable. Is Ollama running there? On another computer it has to listen on the network: OLLAMA_HOST=0.0.0.0"
      : "Not reachable. Is the server running, and is the address right?";
  }
  const models = `${s.models} model${s.models === 1 ? "" : "s"}`;
  return `Answers in ${s.ms} ms · ${models}${s.hasModel ? ` · has ${r.model}` : r.model ? ` · no ${r.model}` : ""}`;
}

export function ConnectionTest(): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    const c = agentClient();
    if (!c) { setError("The agent is not running."); return; }
    setBusy(true);
    setError(null);
    try {
      setReport(await c.request<ConnectionReport>("_localcode/server/test", {}));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="set-conn">
      <button type="button" class="button-quiet" disabled={busy} onClick={() => void run()}>
        {busy ? "Testing…" : report ? "Test again" : "Test connection"}
      </button>
      {error ? <p class="set-error" role="alert">{error}</p> : null}
      {report ? (
        <ul class="set-list" aria-live="polite">
          {report.servers.map((s) => (
            <li key={s.url} class={s.ok ? undefined : "is-off"}>
              <span class={`mcp-knot ${s.ok ? (s.hasModel || !report.model ? "is-on" : "") : "is-error"}`.trim()} role="img" aria-label={s.ok ? "Answers" : "Not reachable"} />
              <span class="set-path" title={s.url}>{s.url}</span>
              <span class="set-conn-line">{serverLine(s, report)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
