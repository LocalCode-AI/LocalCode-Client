import type { JSX } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { agentClient, models } from "../state/app";
import { Collapse } from "./motion";
import { Icon } from "./Icon";
import { Segments } from "./Segments";

// Subagents on the Skills page: the built-in two, yours and the project's, each opening to what it
// does; New subagent makes one of your own (~/.localcode/agents/<name>.md, the file the agent reads).
// The agent hands a part of a task to one of them when it fits, or when you name it in a prompt.

type Tools = "look" | "all" | string[];
export interface SubagentView { name: string; description: string; tools: Tools; model?: string; prompt?: string; source: "builtin" | "user" | "project"; file?: string }

interface Draft { name: string; description: string; tools: "look" | "all"; model: string; prompt: string; isNew: boolean }

const errText = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);
const TOOLS_LABEL = { look: "Only looks", all: "All tools" } as const;
export const toolsLine = (t: Tools): string => (t === "look" ? "Reads and searches, changes nothing" : t === "all" ? "Has your tools; each step asks like yours" : `Tools: ${t.join(", ")}`);

export function Subagents({ cwd }: { cwd: string | null }): JSX.Element | null {
  const [list, setList] = useState<SubagentView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const c = agentClient();
    if (!c) return;
    try {
      const r = await c.request<{ agents: SubagentView[] }>("_localcode/subagents/list", cwd ? { cwd } : {});
      setList(r.agents);
      setError(null);
    } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { void load(); }, [cwd]);
  if (!list) return error ? <p class="set-error" role="alert">{error}</p> : null;

  const save = async (d: Draft) => {
    const c = agentClient();
    if (!c) return;
    setBusy(true);
    try {
      await c.request("_localcode/subagents/save", { name: d.name, description: d.description, tools: d.tools, model: d.model || undefined, prompt: d.prompt, overwrite: !d.isNew });
      setDraft(null);
      setOpen(d.name.trim().toLowerCase());
      await load();
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const remove = async (name: string) => {
    const c = agentClient();
    if (!c) return;
    try {
      await c.request("_localcode/subagents/delete", { name });
      setOpen(null);
      setDraft(null);
      await load();
    } catch (e) { setError(errText(e)); }
  };

  return (
    <section class="set-group subagents" aria-label="Subagents" style={{ "--i": 2 }}>
      <div class="subagents-head">
        <h2 class="set-group-name">Subagents</h2>
        <button type="button" class="quiet-button" disabled={busy} onClick={() => { setOpen(null); setDraft({ name: "", description: "", tools: "look", model: "", prompt: "", isNew: true }); setError(null); }}>
          <Icon name="plus" /><span>New subagent</span>
        </button>
      </div>
      <p class="subagents-about">A subagent takes a part of a task with a fresh context and gives back a short report, so the model keeps room for what matters. Name one in a prompt (&ldquo;let the reviewer look at it&rdquo;) or let the agent pick.</p>
      <Collapse open={Boolean(draft?.isNew)} fade>
        {draft?.isNew ? <Editor draft={draft} setDraft={setDraft} busy={busy} onSave={save} onCancel={() => setDraft(null)} /> : null}
      </Collapse>
      {error ? <p class="set-error" role="alert">{error}</p> : null}
      {list.map((a) => {
        const isOpen = open === a.name;
        const editing = draft && !draft.isNew && draft.name === a.name;
        return (
          <div key={a.name} class={`set-row skill-row${isOpen ? " is-open" : ""}`}>
            <div class="set-text">
              <button type="button" class="skill-head" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : a.name); setDraft(null); }}>
                <span class="skill-name">{a.name}<Icon name="chevron-right" size={14} /></span>
                <span class="skill-desc">{a.description}</span>
              </button>
            </div>
            <div class="set-control"><span class="micro">{a.source === "builtin" ? "BUILT IN" : a.source === "project" ? "PROJECT" : "YOURS"}</span></div>
            <Collapse open={isOpen}>
              {editing ? (
                <Editor draft={draft} setDraft={setDraft} busy={busy} onSave={save} onCancel={() => setDraft(null)} onDelete={() => void remove(a.name)} />
              ) : (
                <div class="skill-editor is-readonly">
                  <p class="skill-readonly">{toolsLine(a.tools)}{a.model ? `. Runs on ${a.model} when your server has it.` : "."}</p>
                  {a.prompt ? <pre class="skill-body">{a.prompt}</pre> : null}
                  {a.source === "user" ? (
                    <div class="skill-actions">
                      <button type="button" class="button-quiet" onClick={() => setDraft({
                        name: a.name, description: a.description, tools: a.tools === "all" ? "all" : "look", model: a.model ?? "", prompt: a.prompt ?? "", isNew: false,
                      })}>Edit</button>
                    </div>
                  ) : null}
                </div>
              )}
            </Collapse>
          </div>
        );
      })}
    </section>
  );
}

function Editor({ draft, setDraft, busy, onSave, onCancel, onDelete }: {
  draft: Draft; setDraft: (d: Draft) => void; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void; onDelete?: () => void;
}): JSX.Element {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const edit = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const choices = models.value?.models ?? [];
  return (
    <form class="skill-editor" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
      {draft.isNew ? (
        <label class="skill-field">
          <span class="set-label">Name</span>
          <input class="set-input skill-input mono" value={draft.name} maxLength={40} spellcheck={false} autoComplete="off" placeholder="reviewer"
            disabled={busy} onInput={(e) => edit({ name: e.currentTarget.value })} />
          <span class="set-hint">Lowercase letters and digits, with - between words.</span>
        </label>
      ) : null}
      <label class="skill-field">
        <span class="set-label">What it is for</span>
        <textarea class="skill-text" rows={2} value={draft.description} disabled={busy} placeholder="Reviews a change for bugs and missing tests"
          onInput={(e) => edit({ description: e.currentTarget.value })} />
      </label>
      <div class="skill-field">
        <span class="set-label" id={`${id}-tools`}>May</span>
        <Segments choices={["look", "all"]} cur={draft.tools} labelId={`${id}-tools`} labelOf={(c) => TOOLS_LABEL[c as "look" | "all"]} pick={(c) => edit({ tools: c as "look" | "all" })} />
        <span class="set-hint">{toolsLine(draft.tools)}</span>
      </div>
      <label class="skill-field">
        <span class="set-label">Model</span>
        <select class="set-select" value={draft.model} disabled={busy} onChange={(e) => edit({ model: e.currentTarget.value })}>
          <option value="">The chat&rsquo;s model</option>
          {choices.map((m) => <option key={m} value={m}>{m}</option>)}
          {draft.model && !choices.includes(draft.model) ? <option value={draft.model}>{draft.model}</option> : null}
        </select>
      </label>
      <label class="skill-field">
        <span class="set-label">Instructions</span>
        <textarea class="skill-text is-code" value={draft.prompt} disabled={busy} spellcheck={false} placeholder="Read the diff, then report bugs and missing tests, the most important first."
          onInput={(e) => edit({ prompt: e.currentTarget.value })} />
      </label>
      {asking ? (
        <div class="skill-actions">
          <span class="skill-question">Delete this subagent?</span>
          <button type="button" class="button-quiet danger" onClick={onDelete}>Delete</button>
          <button type="button" class="button-quiet" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      ) : (
        <div class="skill-actions">
          <button type="submit" class="button-primary" disabled={busy}>Save</button>
          <button type="button" class="button-quiet" onClick={onCancel}>Cancel</button>
          {onDelete ? <button type="button" class="button-quiet danger" onClick={() => setAsking(true)}>Delete</button> : null}
        </div>
      )}
    </form>
  );
}
