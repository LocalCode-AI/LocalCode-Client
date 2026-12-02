import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { McpServerView, McpTemplateView } from "../acp/types";
import { activeId, chats } from "../state/app";
import { chatKind } from "../state/group";
import {
  addMcpTemplate, loadMcp, loadMcpTemplates, mcpError, mcpKnot, mcpMeta, mcpOn, mcpServers, mcpSummary, mcpTemplates, setMcpEnabled, watchMcp,
} from "../state/mcp";
import { Collapse } from "./motion";

// Settings > Integrations > MCP servers: the agent's MCP servers for the open folder, listed like
// the trusted folders, each with a knot for its state, its tools and a switch.

const sentenceCase = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** The open chat's folder; null for a quick chat or no chat. */
function openFolder(): string | null {
  const chat = chats.value.find((c) => c.id === activeId.value);
  return chat && chatKind(chat) !== "chat" ? chat.cwd : null;
}

/** The row's control: how many of the servers run, once the list is in; the agent's value until then. */
export function McpAction({ fallback }: { fallback: string }): JSX.Element {
  const list = mcpServers.value;
  return <span class="set-value">{list ? mcpSummary(list) : sentenceCase(fallback)}</span>;
}

function McpItem({ s, cwd, refuse }: { s: McpServerView; cwd: string | null; refuse: (e: string | null) => void }): JSX.Element {
  // Shown at once; the agent's answer replaces it, a refusal puts the old state back.
  const [pending, setPending] = useState<boolean | null>(null);
  const on = pending ?? mcpOn(s);
  const knot = mcpKnot(s.status);
  const meta = mcpMeta(s);
  const untrusted = s.status === "untrusted";
  const flip = () => {
    const next = !on;
    setPending(next);
    void setMcpEnabled(cwd, s.name, next).then((e) => { refuse(e); setPending(null); });
  };
  return (
    <li class={`mcp-item${on ? "" : " is-off"}`}>
      <span class={`mcp-knot ${knot.cls}`.trim()} role="img" aria-label={knot.label} title={knot.label} />
      <span class="mcp-name">{s.name}</span>
      <span class="set-path" title={s.target}>{s.target}</span>
      {meta ? <span class="mcp-meta" title={s.tools.length ? s.tools.join(", ") : undefined}>{meta}</span> : null}
      <button
        type="button" role="switch" aria-checked={on} aria-label={`MCP server ${s.name}`}
        class={`switch${on ? " is-on" : ""}`} disabled={untrusted}
        title={untrusted ? "Trust this folder first: project servers only start in trusted folders." : undefined}
        onClick={flip}
      >
        <span class="switch-knob" />
      </button>
      {s.status === "error" && s.error ? <span class="mcp-reason" role="status">{s.error}</span> : null}
    </li>
  );
}

/** A part of the note ending in one full stop; its first word kept as written (npx, a command). */
const sentence = (t: string) => (t ? `${t.trim().replace(/[.\s]+$/, "")}.` : "");

/**
 * A ready-made server: its name, what it gives the agent, and "Add <name>". That button only opens
 * what it would run (the exact command, who makes it, what it needs); "Add and start" adds it.
 */
function McpTemplateItem({ t, cwd }: { t: McpTemplateView; cwd: string | null }): JSX.Element {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panel = `mcp-add-${t.id}`;
  const add = async () => {
    if (busy) return;
    setBusy(true);
    const refused = await addMcpTemplate(cwd, t.id);
    setBusy(false);
    setError(refused);
    if (!refused) setAsking(false);
  };
  return (
    <li class="mcp-template">
      <span class="mcp-name">{t.title}</span>
      <span class="mcp-template-text" title={t.description}>{t.description}</span>
      <button
        type="button" class="button-quiet" aria-expanded={asking} aria-controls={panel}
        onClick={() => { setAsking(!asking); setError(null); }}
      >
        Add {t.id}
      </button>
      <Collapse open={asking} id={panel}>
        <div class="mcp-confirm" role="group" aria-label={`Add ${t.id}: what it runs`}>
          <span class="mcp-confirm-label">Runs on this computer</span>
          <code class="mcp-command">{t.command}</code>
          <p class="mcp-confirm-note">
            {sentence(t.license)} Needs {t.needs.replace(/[.\s]+$/, "")}. {sentence(t.firstStart)} Each of its tools asks you before it runs.
          </p>
          <div class="mcp-confirm-actions">
            <button type="button" class="button-primary" disabled={busy} onClick={() => void add()}>Add and start</button>
            <button type="button" class="button-quiet" onClick={() => setAsking(false)}>Cancel</button>
          </div>
          {error ? <p class="set-error" role="alert">{error}</p> : null}
        </div>
      </Collapse>
    </li>
  );
}

/** The ready-made servers not added yet, under the list. */
function McpTemplates({ cwd }: { cwd: string | null }): JSX.Element | null {
  const list = (mcpTemplates.value ?? []).filter((t) => !t.added);
  if (!list.length) return null;
  return (
    <ul class="set-list mcp-templates" aria-label="Ready-made MCP servers">
      {list.map((t) => <McpTemplateItem key={t.id} t={t} cwd={cwd} />)}
    </ul>
  );
}

/** Below the row, over its full width: every server of the user and of the open folder. */
export function McpList(): JSX.Element | null {
  const cwd = openFolder();
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    watchMcp(cwd);
    void loadMcp(cwd);
    void loadMcpTemplates();
    return () => watchMcp(undefined);
  }, [cwd]);
  const list = mcpServers.value;
  if (mcpError.value && !list) return <p class="set-list-none" role="status">{mcpError.value}</p>;
  if (!list) return null;
  if (!list.length) {
    return (
      <>
        <p class="set-list-none">No MCP servers yet. Add them under "mcpServers" in config.json, or in .mcp.json of a trusted project.</p>
        <McpTemplates cwd={cwd} />
      </>
    );
  }
  return (
    <>
      <ul class="set-list" aria-label="MCP servers">
        {list.map((s) => <McpItem key={`${s.scope}-${s.name}`} s={s} cwd={cwd} refuse={setRefusal} />)}
      </ul>
      {refusal ? <p class="set-list-none set-error" role="alert">{refusal}</p> : null}
      <McpTemplates cwd={cwd} />
    </>
  );
}
