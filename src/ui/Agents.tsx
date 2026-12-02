import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentState } from "../acp/types";
import { agentPanel, agentRows, hubOn, openAgent, readAgent, sendToAgent, type AgentRow } from "../state/agents";
import { baseName } from "./files";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { useLeaving } from "./motion";

// The other agents on this computer, under the chats: LocalCode sessions of other windows and
// terminals, and foreign agents. Each row's square is the knot of the thread, in the agent's state.

const STATE_LABEL: Record<AgentState, string> = {
  idle: "Idle",
  working: "Working",
  blocked: "Waiting for permission",
  done: "Done",
};

/** The small label after the name: a foreign agent's kind; a LocalCode session's folder. */
const sideLabel = (r: AgentRow) => r.kind ?? (r.agent.cwd ? baseName(r.agent.cwd) : "chat");

export function AgentKnot({ state }: { state: AgentState }): JSX.Element {
  return <span class={`agent-knot is-${state}`} role="img" aria-label={STATE_LABEL[state]} title={STATE_LABEL[state]} />;
}

/** The sidebar's "on this computer" group: the agents running now; nothing while the hub is off. */
export function AgentsGroup(): JSX.Element | null {
  if (!hubOn.value) return null;
  const rows = agentRows.value;
  // Nobody else running: no heading and no empty line, so the sidebar keeps that room for chats.
  if (rows.length === 0) return null;
  const open = agentPanel.value;
  return (
    <section class="side-agents" aria-labelledby="side-agents-label">
      <h2 id="side-agents-label" class="side-group-name">on this computer</h2>
      {rows.map((r) => (
        <button
          key={r.agent.id} type="button" class={`side-row agent-row${open === r.agent.id ? " is-open" : ""}`} data-agent-id={r.agent.id}
          title={r.agent.cwd || r.agent.name} aria-haspopup="dialog" aria-expanded={open === r.agent.id}
          onClick={() => (open === r.agent.id ? (agentPanel.value = null) : openAgent(r.agent.id))}
        >
          <AgentKnot state={r.agent.state} />
          <span class="side-row-title">{r.agent.name}</span>
          <span class="side-row-time">{sideLabel(r)}</span>
        </button>
      ))}
    </section>
  );
}

type Answer = { answer: string | null; state: AgentState } | { error: string } | null;

const GAP = 8;
const EDGE = 12;
const TOP = 52;

/**
 * The open agent's panel: its last answer and a field that messages it as "you". It hangs beside
 * its row in the sidebar; Escape or a click elsewhere closes it.
 */
export function AgentPanel(): JSX.Element | null {
  const { shown, leaving, onAnimationEnd } = useLeaving(agentPanel.value);
  // The agent as last listed, so a panel whose agent just left can still close with its name.
  const last = useRef<AgentRow | null>(null);
  const row = agentRows.value.find((r) => r.agent.id === shown) ?? null;
  if (row) last.current = row;
  const r = row ?? (last.current?.agent.id === shown ? last.current : null);
  if (!shown || !r) return null;
  return <Panel key={shown} row={r} leaving={leaving} onAnimationEnd={onAnimationEnd} />;
}

function Panel({ row, leaving, onAnimationEnd }: { row: AgentRow; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void }): JSX.Element {
  const { agent } = row;
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [answer, setAnswer] = useState<Answer>(null);
  const close = () => { agentPanel.value = null; };

  // Read again whenever its state changes: a finished turn has a new answer.
  useEffect(() => {
    let current = true;
    void readAgent(agent.id).then((a) => { if (current) setAnswer(a); });
    return () => { current = false; };
  }, [agent.id, agent.state]);

  // Beside its row, kept inside the window, placed before it shows (and again as its answer comes in).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const anchor = document.querySelector<HTMLElement>(`[data-agent-id="${CSS.escape(agent.id)}"]`)?.getBoundingClientRect();
    const left = anchor ? anchor.right + GAP + EDGE : EDGE;
    const top = Math.max(TOP, Math.min((anchor?.top ?? TOP) - GAP, window.innerHeight - el.offsetHeight - EDGE));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [agent.id, answer]);

  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Element;
      // A click on a row of the group opens that agent (or closes this one) itself.
      if (!box.current?.contains(t) && !t.closest?.(".agent-row")) close();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving]);
  // Focus goes back to the row when the panel closes from the keyboard.
  useEffect(() => {
    if (!leaving || !box.current?.contains(document.activeElement)) return;
    document.querySelector<HTMLElement>(`[data-agent-id="${CSS.escape(agent.id)}"]`)?.focus();
  }, [leaving]);

  const submit = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setNote(null);
    const error = await sendToAgent(agent.id, t);
    setSending(false);
    if (error) { setNote({ tone: "error", text: error }); return; }
    setText("");
    setNote({ tone: "info", text: `Sent to ${agent.name}.` });
  };

  const label = `Message ${agent.name}`;
  const got = answer && !("error" in answer) ? answer : null;
  return (
    <div
      ref={box} class={`agent-panel${leaving ? " is-leaving" : ""}`} role="dialog" aria-label={agent.name}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd}
    >
      <div class="agent-panel-head">
        <AgentKnot state={agent.state} />
        <span class="agent-panel-name">{agent.name}</span>
        <span class="micro">{row.kind ?? "localcode"}</span>
        <button type="button" class="icon-button" aria-label="Close" title="Close (Esc)" onClick={close}><Icon name="x" /></button>
      </div>
      <p class="agent-panel-meta micro">
        {STATE_LABEL[agent.state].toLowerCase()}{agent.cwd ? <> in <span title={agent.cwd}>{baseName(agent.cwd)}</span></> : null}
      </p>
      <div class="agent-panel-answer">
        <p class="agent-panel-label micro">last answer</p>
        {answer === null ? null
          : "error" in answer ? <p class="agent-panel-none">{answer.error}</p>
          : got?.answer ? <div class="agent-panel-text"><Markdown text={got.answer} /></div>
          : <p class="agent-panel-none">No answer yet.</p>}
      </div>
      <form class="agent-panel-send" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <textarea
          ref={field} rows={2} value={text} placeholder={label} aria-label={label} spellcheck={false}
          onInput={(e) => { setText(e.currentTarget.value); if (note?.tone === "info") setNote(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); } }}
        />
        <button type="submit" class="send-button" aria-label="Send" title="Send (Enter)" disabled={!text.trim() || sending}>
          <Icon name="arrow-up" />
        </button>
      </form>
      <p class={`agent-panel-note${note?.tone === "error" ? " is-error" : ""}`} role={note?.tone === "error" ? "alert" : "status"}>
        {note?.text ?? ""}
      </p>
    </div>
  );
}
