import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { McpServerView } from "../acp/types";
import { activeId, chats } from "../state/app";
import { chatKind } from "../state/group";
import { loadMcp, mcpError, mcpKnot, mcpMeta, mcpOn, mcpServers, mcpSummary, setMcpEnabled, watchMcp } from "../state/mcp";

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

/** Below the row, over its full width: every server of the user and of the open folder. */
export function McpList(): JSX.Element | null {
  const cwd = openFolder();
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    watchMcp(cwd);
    void loadMcp(cwd);
    return () => watchMcp(undefined);
  }, [cwd]);
  const list = mcpServers.value;
  if (mcpError.value && !list) return <p class="set-list-none" role="status">{mcpError.value}</p>;
  if (!list) return null;
  if (!list.length) {
    return <p class="set-list-none">No MCP servers yet. Add them under "mcpServers" in config.json, or in .mcp.json of a trusted project.</p>;
  }
  return (
    <>
      <ul class="set-list" aria-label="MCP servers">
        {list.map((s) => <McpItem key={`${s.scope}-${s.name}`} s={s} cwd={cwd} refuse={setRefusal} />)}
      </ul>
      {refusal ? <p class="set-list-none set-error" role="alert">{refusal}</p> : null}
    </>
  );
}
