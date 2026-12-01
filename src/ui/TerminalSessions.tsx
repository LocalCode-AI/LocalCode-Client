import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { AgentKind } from "../acp/types";
import { externalSessions, openExternal, unopened, watchExternal } from "../state/external";

// Under an agent in the Agents area: every session of it found on this computer (its command line,
// its desktop app, an editor) that is not a chat here yet. A click opens one as a chat with its
// transcript; the next message there resumes it.

/** Rows shown before "Show more". */
export const TERMINAL_ROWS = 4;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ago = (t: number, now = Date.now()) => {
  const d = Math.max(0, now - t);
  if (d < MIN) return "now";
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  return `${Math.floor(d / DAY)}d`;
};

const SOURCE: Record<string, { short: string; long: string }> = {
  desktop: { short: "app", long: "From the desktop app" },
  editor: { short: "editor", long: "From an editor" },
  terminal: { short: "cli", long: "From the terminal" },
};

export function TerminalSessions({ agent, query = "" }: { agent: AgentKind; query?: string }): JSX.Element | null {
  const [all, setAll] = useState(false);
  useEffect(() => watchExternal(), []);
  const list = unopened(externalSessions.value, agent, query);
  if (!list.length) return null;
  // A search shows every match.
  const shown = all || query.trim() ? list : list.slice(0, TERMINAL_ROWS);
  return (
    <div class="side-terminal" role="group" aria-label="Sessions found on this computer">
      <p class="side-terminal-label">{`found on this computer · ${list.length}`}</p>
      {shown.map((s) => (
        <button
          key={s.sessionId} type="button" class="side-row terminal-row"
          title={`${s.title}\n${s.cwd}\n${SOURCE[s.source ?? "terminal"].long}${s.live ? ", still open" : ""}\nOpen it here to read it and continue`}
          onClick={() => void openExternal(s)}
        >
          <span class={`terminal-dot${s.live ? " is-live" : ""}`} role="img" aria-label={s.live ? "Still open" : "Ended"} />
          <span class="side-row-title">{s.title}</span>
          <span class="side-row-time">{`${SOURCE[s.source ?? "terminal"].short} · ${s.live ? "live" : ago(s.updatedAt)}`}</span>
        </button>
      ))}
      {list.length > TERMINAL_ROWS && !query.trim() ? (
        <button type="button" class="side-terminal-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${list.length - TERMINAL_ROWS} more`}
        </button>
      ) : null}
    </div>
  );
}
