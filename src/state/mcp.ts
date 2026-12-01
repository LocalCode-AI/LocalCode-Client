import { signal } from "@preact/signals";
import type { McpServerView, McpServersList, McpStatus } from "../acp/types";
import { agentClient, onAgentNotification } from "./app";

// The agent's MCP servers for one folder, as `_localcode/mcp/list` reports them. Settings shows
// them with a switch each; they are added in config.json or a project's .mcp.json.

/** The last answer; null before one arrives. */
export const mcpServers = signal<McpServerView[] | null>(null);
/** Why the list could not be loaded or a switch was refused; null when all is well. */
export const mcpError = signal<string | null>(null);

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const NO_MCP = "This agent version has no MCP servers. Update LocalCode.";
const tooOld = (e: unknown) => /method not found|unknown method/i.test(errText(e));

// The folder the list is shown for while Settings shows it; undefined when nobody looks.
let watched: string | null | undefined;
let loading = false;
let again = false;

const params = (cwd: string | null) => (cwd ? { cwd } : {});

/** Asks the agent for the user's servers and those of `cwd` (null: no project folder). */
export async function loadMcp(cwd: string | null): Promise<void> {
  const c = agentClient();
  if (!c) {
    mcpError.value = "The agent is not running.";
    return;
  }
  // A change that comes while a list is on its way asks once more afterwards.
  if (loading) { again = true; return; }
  loading = true;
  try {
    mcpServers.value = (await c.request<McpServersList>("_localcode/mcp/list", params(cwd))).servers;
    mcpError.value = null;
  } catch (e) {
    mcpError.value = tooOld(e) ? NO_MCP : errText(e);
  } finally {
    loading = false;
  }
  if (again) {
    again = false;
    if (watched !== undefined) await loadMcp(watched);
  }
}

/** Settings shows the list for `cwd` (undefined: not any more); it follows the agent's changes meanwhile. */
export function watchMcp(cwd: string | null | undefined): void {
  watched = cwd;
}

/** Turns a server on (which also allows a project's server) or off; resolves with the refusal, or null. */
export async function setMcpEnabled(cwd: string | null, name: string, enabled: boolean): Promise<string | null> {
  const c = agentClient();
  if (!c) return "The agent is not running.";
  try {
    mcpServers.value = (await c.request<McpServersList>("_localcode/mcp/set", { ...params(cwd), name, enabled })).servers;
    mcpError.value = null;
    return null;
  } catch (e) {
    return tooOld(e) ? NO_MCP : errText(e);
  }
}

onAgentNotification((method) => {
  if (method === "_localcode/mcp/changed" && watched !== undefined) void loadMcp(watched);
});

/** The knot's look and words for a status: green connected, blue breathing while starting, red on an error. */
export function mcpKnot(status: McpStatus): { cls: string; label: string } {
  switch (status) {
    case "connected": return { cls: "is-on", label: "Connected" };
    case "starting": return { cls: "is-starting", label: "Starting" };
    case "error": return { cls: "is-error", label: "Error" };
    case "untrusted": return { cls: "", label: "Folder not trusted" };
    case "needs-approval": return { cls: "", label: "Not allowed yet" };
    default: return { cls: "", label: "Off" };
  }
}

/** Whether its switch shows on: it may run (a project's server waiting for a yes is not on yet). */
export const mcpOn = (s: McpServerView) => s.enabled && s.status !== "untrusted" && s.status !== "needs-approval";

/** "3 tools", or what keeps it from running. */
export function mcpMeta(s: McpServerView): string {
  if (s.status === "connected") return `${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`;
  if (s.status === "untrusted") return "project, folder not trusted";
  if (s.status === "needs-approval") return "project, not allowed yet";
  return s.scope === "project" ? "project" : "";
}

/** What the row says at its right: how many run. */
export function mcpSummary(list: McpServerView[]): string {
  if (!list.length) return "None";
  const on = list.filter((s) => s.status === "connected").length;
  return `${on} of ${list.length} connected`;
}
