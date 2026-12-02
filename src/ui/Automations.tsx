import type { JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { AutomationRun, AutomationView } from "../acp/types";
import { commandKey } from "../keys";
import { agentStatus, chatState, openChat, page } from "../state/app";
import {
  ALLOW_LABEL, ALLOW_WORDS, automationDraft, automations, automationsClock, automationsError, automationsLoaded, closeDraft,
  deleteAutomation, editDraft, loadAutomations, NAME_MAX, newDraft, openAutomations, openDraft, runAutomationNow, saveDraft,
  setAutomationEnabled, type AutomationDraft, type ScheduleKind,
} from "../state/automations";
import { age } from "../state/overview";
import { canOpenBeside, openBeside } from "../state/split";
import { pickFolder } from "./files";
import { Icon } from "./Icon";
import { Collapse, Roll, usePageIn } from "./motion";
import { Segments } from "./Segments";
import { PageHead } from "./TitleBar";

// Ages and next times move on while the page is open.
const TICK_MS = 30_000;
const KINDS: ScheduleKind[] = ["daily", "weekdays", "hours", "once"];
const KIND_LABEL: Record<ScheduleKind, string> = { daily: "Daily", weekdays: "Weekdays", hours: "Every few hours", once: "Once" };
const RESULT_LABEL: Record<AutomationRun["result"], string> = {
  running: "Running", done: "Done", failed: "Failed", cancelled: "Stopped", skipped: "Skipped",
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A coming time, short: "today 09:00", "tomorrow 09:00", "Mon 7 Dec 09:00". */
export function when(t: number, now: number): string {
  const d = new Date(t);
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  if (diff === 0) return `today ${clock}`;
  if (diff === 1) return `tomorrow ${clock}`;
  if (diff === -1) return `yesterday ${clock}`;
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : ""} ${clock}`;
}

/** Where a run's knot stands: a run still going that waits for your answer is brass. */
type Knot = "running" | "waiting" | "done" | "failed" | "quiet";
function knotOf(r: AutomationRun | undefined, running: AutomationView["running"]): Knot {
  if (running) return chatState(running.chatId).value.permission ? "waiting" : "running";
  if (!r) return "quiet";
  return r.result === "done" ? "done" : r.result === "failed" ? "failed" : r.result === "running" ? "running" : "quiet";
}
const KNOT_LABEL: Record<Knot, string> = { running: "Running", waiting: "Waiting for you", done: "Last run done", failed: "Last run failed", quiet: "Not run yet" };

function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** A run's chat: a click opens it, with Cmd or Ctrl beside the chat that was open. */
function openRun(e: MouseEvent, chatId: string): void {
  if (commandKey(e) && canOpenBeside(chatId)) {
    page.value = "chat";
    openBeside(chatId);
    return;
  }
  void openChat(chatId);
}

const isField = (t: EventTarget | null): t is HTMLElement => t instanceof HTMLElement && t.matches("input, textarea");

/**
 * Escape inside the page: a question closes first, then a field lets go, then an open editor
 * closes. What is left goes to the window, which closes the page.
 */
function onPageKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
  const d = automationDraft.value;
  if (d?.ask) { editDraft({ ask: null }); e.preventDefault(); return; }
  if (isField(e.target)) { e.target.blur(); e.preventDefault(); return; }
  if (d) { closeDraft(); e.preventDefault(); }
}

/** Starting points for the empty page: each opens the editor filled in. */
const EXAMPLES: Array<{ label: string; draft: Partial<AutomationDraft> }> = [
  { label: "Review the changes every weekday morning", draft: { name: "Morning review", prompt: "/review", kind: "weekdays", time: "08:30", mode: "plan" } },
  { label: "Look for outdated packages once a day", draft: { name: "Outdated packages", prompt: "Check which dependencies are outdated and list them with their newest versions. Change nothing.", kind: "daily", time: "09:00", mode: "plan" } },
];

/** Automations replaces the chat column like Skills; Escape or the sidebar goes back. */
export function Automations(): JSX.Element {
  const enter = usePageIn();
  const running = agentStatus.value.running;
  useEffect(() => { if (running) void loadAutomations(); }, [running]);
  const now = useNow();
  const draft = automationDraft.value;
  const list = automations.value;
  const loaded = automationsLoaded.value;

  return (
    <section class={`chat settings-page automations-page${enter}`} aria-label="Automations" onKeyDown={onPageKey}>
      <PageHead>
        <div class="chat-head-title" data-tauri-drag-region />
        <button type="button" class="quiet-button" data-new-automation disabled={!running} onClick={() => openAutomations(true)}>
          <Icon name="plus" /><span>New automation</span>
        </button>
        <button type="button" class="icon-button" aria-label="Close automations" title="Close automations (Esc)" onClick={() => (page.value = "chat")}>
          <Icon name="x" />
        </button>
      </PageHead>
      <div class="scroll">
        <div class="column settings automations">
          <h1 class="page-title">Automations</h1>
          <p class="auto-lead">Tasks that run on their own while LocalCode is open. Each run starts a new chat.</p>
          {!running ? <p class="settings-none">Automations load once the agent is running.</p> : null}
          {running && automationsError.value ? <p class="set-error" role="alert">{automationsError.value}</p> : null}
          {running && loaded && !automationsClock.value ? (
            <p class="auto-clock" role="status">Another LocalCode keeps their schedule right now. They still run on time.</p>
          ) : null}
          <Collapse open={draft?.id === null} fade>
            <section class="set-group auto-new" aria-label="New automation">
              <h2 class="set-group-name">New automation</h2>
              {draft?.id === null ? <Editor draft={draft} now={now} /> : null}
            </section>
          </Collapse>
          {loaded ? (
            list.length ? (
              <section class="set-group" aria-label="Your automations" style={{ "--i": 0 }}>
                <h2 class="set-group-name">Your automations</h2>
                {list.map((a) => <Row key={a.id} a={a} draft={draft} now={now} />)}
              </section>
            ) : draft?.id === null ? null : (
              <div class="auto-empty set-group" style={{ "--i": 0 }}>
                <p class="set-list-none">No automations yet. Start from one of these, or from New automation.</p>
                {EXAMPLES.map((x) => (
                  <button key={x.label} type="button" class="example" disabled={!running} onClick={() => { automationDraft.value = { ...newDraft(), ...x.draft }; }}>
                    <Icon name="clock" /><span>{x.label}</span>
                  </button>
                ))}
              </div>
            )
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** One automation: its knot, name, schedule and last run; Run now and its switch; a click opens it. */
function Row({ a, draft, now }: { a: AutomationView; draft: AutomationDraft | null; now: number }): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const open = draft?.id === a.id;
  const nameId = useId();
  const editorId = useId();
  const last = a.runs[0];
  const knot = knotOf(last, a.running);
  const toggle = async () => { setError(await setAutomationEnabled(a.id, !a.enabled)); };
  const run = async () => {
    setStarting(true);
    setError(await runAutomationNow(a.id));
    setStarting(false);
  };
  const nextLine = !a.enabled ? "Off" : a.next === null ? "No next run" : `Next ${when(a.next, now)}`;

  return (
    <div class={`set-row auto-row${open ? " is-open" : ""}${a.enabled ? "" : " is-off"}`} data-automation={a.id}>
      <div class="set-text">
        <button type="button" class="auto-head" aria-expanded={open} aria-controls={editorId} onClick={() => openDraft(a)}>
          <span class="auto-name" id={nameId}>
            <span class={`auto-knot is-${knot}`} role="img" aria-label={KNOT_LABEL[knot]} />
            <span class="auto-title">{a.name}</span>
            <Icon name="chevron-right" size={14} />
          </span>
          <span class="auto-when">{a.when}<span class="auto-sep" aria-hidden="true"> · </span>{nextLine}</span>
        </button>
        <LastRun a={a} last={last} now={now} />
        {error ? <span class="set-error" role="alert">{error}</span> : null}
      </div>
      <div class="set-control">
        <button type="button" class="button-quiet auto-run" disabled={starting || !!a.running} onClick={() => void run()}>
          {a.running ? "Running" : "Run now"}
        </button>
        <button
          type="button" role="switch" aria-checked={a.enabled} aria-labelledby={nameId} title={a.enabled ? "On" : "Off"}
          class={`switch${a.enabled ? " is-on" : ""}`} onClick={() => void toggle()}
        >
          <span class="switch-knob" />
        </button>
      </div>
      <Collapse open={open} id={editorId}>
        {open && draft ? <Editor draft={draft} now={now} runs={a.runs} /> : null}
      </Collapse>
    </div>
  );
}

/** The line under a row: the run going on (and whether it waits for you), or the last one, with its chat. */
function LastRun({ a, last, now }: { a: AutomationView; last: AutomationRun | undefined; now: number }): JSX.Element | null {
  if (a.running) {
    const waits = Boolean(chatState(a.running.chatId).value.permission);
    return (
      <span class={`auto-last${waits ? " is-waiting" : ""}`}>
        {waits ? "Waiting for you" : "Running now"}
        <ChatLink chatId={a.running.chatId} />
      </span>
    );
  }
  if (!last) return <span class="auto-last">Not run yet</span>;
  return (
    <span class={`auto-last is-${last.result}`}>
      {`Last run ${RESULT_LABEL[last.result].toLowerCase()} ${age(last.at, now) === "now" ? "just now" : `${age(last.at, now)} ago`}`}
      {last.missed !== undefined ? ", late" : ""}
      {last.chatId ? <ChatLink chatId={last.chatId} /> : null}
    </span>
  );
}

function ChatLink({ chatId }: { chatId: string }): JSX.Element {
  return (
    <button type="button" class="text-button auto-link" title="Open the chat (Ctrl or Cmd: beside this one)" onClick={(e) => openRun(e, chatId)}>
      Open chat
    </button>
  );
}

/** The editor for a new or a saved automation, with the saved one's newest runs below it. */
function Editor({ draft, now, runs }: { draft: AutomationDraft; now: number; runs?: AutomationRun[] }): JSX.Element {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const busy = draft.busy;
  // A new automation starts at its name.
  useEffect(() => { if (draft.id === null) nameRef.current?.focus(); }, []);
  // The delete question starts on Cancel, so Enter alone never deletes.
  useEffect(() => { if (draft.ask) question.current?.querySelector<HTMLElement>("button:last-child")?.focus(); }, [draft.ask]);

  const chooseFolder = async () => {
    const folder = await pickFolder(draft.cwd || undefined);
    if (folder) editDraft({ cwd: folder });
  };
  const toggleWord = (w: string) => editDraft({ words: draft.words.includes(w) ? draft.words.filter((x) => x !== w) : [...draft.words, w] });

  return (
    <form class="skill-editor auto-editor" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); void saveDraft(); }}>
      <label class="skill-field">
        <span class="set-label">Name</span>
        <input
          ref={nameRef} class="set-input skill-input" value={draft.name} maxLength={NAME_MAX} autoComplete="off" spellcheck={false}
          placeholder="Morning review" disabled={busy} onInput={(e) => editDraft({ name: e.currentTarget.value })}
        />
      </label>
      <div class="skill-field">
        <label class="set-label" for={`${id}-cwd`}>Project folder</label>
        <div class="auto-folder">
          <input
            id={`${id}-cwd`} class="set-input skill-input mono" value={draft.cwd} spellcheck={false} autoComplete="off"
            placeholder="The folder it works in" disabled={busy} title={draft.cwd} onInput={(e) => editDraft({ cwd: e.currentTarget.value })}
          />
          <button type="button" class="button-quiet" disabled={busy} onClick={() => void chooseFolder()}>
            <Icon name="folder" /><span>Choose</span>
          </button>
        </div>
      </div>
      <label class="skill-field">
        <span class="set-label">What it does</span>
        <textarea
          class="skill-text auto-prompt" rows={3} value={draft.prompt} disabled={busy} aria-describedby={`${id}-prompt`}
          placeholder="A prompt, /review or one of your own commands" onInput={(e) => editDraft({ prompt: e.currentTarget.value })}
        />
        <span class="set-hint" id={`${id}-prompt`}>Each run asks this in a new chat named after the automation and the time.</span>
      </label>
      <div class="skill-field">
        <span class="set-label" id={`${id}-when`}>When</span>
        <Segments choices={KINDS} cur={draft.kind} labelId={`${id}-when`} labelOf={(c) => KIND_LABEL[c as ScheduleKind]} pick={(c) => editDraft({ kind: c as ScheduleKind })} />
        <div class="auto-when-field">
          {draft.kind === "daily" || draft.kind === "weekdays" ? (
            <label class="auto-inline">
              <span>at</span>
              <input type="time" class="set-input auto-time" value={draft.time} disabled={busy} onInput={(e) => editDraft({ time: e.currentTarget.value })} />
            </label>
          ) : draft.kind === "hours" ? (
            <label class="auto-inline">
              <span>every</span>
              <input
                type="text" inputMode="numeric" class="set-input is-number auto-hours" value={draft.every} disabled={busy}
                aria-label="Hours between runs" onInput={(e) => editDraft({ every: e.currentTarget.value })}
              />
              <span>hours</span>
            </label>
          ) : (
            <label class="auto-inline">
              <span>on</span>
              <input type="datetime-local" class="set-input auto-at" value={draft.at} disabled={busy} onInput={(e) => editDraft({ at: e.currentTarget.value })} />
            </label>
          )}
        </div>
        <span class="set-hint">
          {draft.kind === "hours" ? "Counted from when you save it." : "The local time of this computer."} A time missed while LocalCode is closed runs once when it opens again.
        </span>
      </div>
      <div class="skill-field">
        <span class="set-label" id={`${id}-mode`}>Mode</span>
        <Segments choices={["build", "plan"]} cur={draft.mode} labelId={`${id}-mode`} labelOf={(c) => (c === "plan" ? "Plan" : "Build")} pick={(c) => editDraft({ mode: c as "build" | "plan" })} />
      </div>
      <fieldset class="skill-field auto-allow" disabled={busy}>
        <legend class="set-label">Runs without asking</legend>
        <div class="auto-checks">
          {ALLOW_WORDS.map((w) => (
            <button
              key={w} type="button" role="checkbox" aria-checked={draft.words.includes(w)}
              class={`auto-check${draft.words.includes(w) ? " is-on" : ""}`} onClick={() => toggleWord(w)}
            >
              <span class="auto-check-box" aria-hidden="true" />{ALLOW_LABEL[w]}
            </button>
          ))}
        </div>
        <textarea
          class="skill-text is-code auto-more" rows={2} value={draft.more} spellcheck={false} aria-label="Commands or tools, one per line"
          placeholder={"Commands or tools, one per line, such as\nnpm test"} onInput={(e) => editDraft({ more: e.currentTarget.value })}
        />
        <span class="set-hint">Everything else waits for your answer in the run's chat. Dangerous commands always ask.</span>
      </fieldset>
      {draft.error ? <p class="set-error" role="alert">{draft.error}</p> : null}
      {draft.ask === "delete" ? (
        <div class="skill-actions" ref={question}>
          <span class="skill-question">Delete this automation? Its chats stay.</span>
          <button type="button" class="button-quiet danger" onClick={() => void deleteAutomation(draft.id!)}>Delete</button>
          <button type="button" class="button-quiet" onClick={() => editDraft({ ask: null })}>Cancel</button>
        </div>
      ) : (
        <div class="skill-actions">
          <button type="submit" class="button-primary" disabled={busy}><Roll>{draft.id === null ? "Add" : "Save"}</Roll></button>
          <button type="button" class="button-quiet" onClick={closeDraft}>Cancel</button>
          <span class="skill-spacer" />
          {draft.id === null ? null : <button type="button" class="button-quiet danger" disabled={busy} onClick={() => editDraft({ ask: "delete" })}>Delete</button>}
        </div>
      )}
      {runs?.length ? <Runs runs={runs} now={now} /> : null}
    </form>
  );
}

/** The newest runs, each on the thread with its knot, time, result and chat. */
function Runs({ runs, now }: { runs: AutomationRun[]; now: number }): JSX.Element {
  return (
    <section class="set-sub auto-runs" aria-label="Recent runs">
      <h4 class="set-sub-name">Recent runs</h4>
      <ul class="auto-run-list">
        {runs.slice(0, 8).map((r) => (
          <li key={r.id} class={`auto-run-item is-${r.result}`}>
            <span class={`auto-knot is-${r.result === "done" ? "done" : r.result === "failed" ? "failed" : r.result === "running" ? "running" : "quiet"}`} aria-hidden="true" />
            <span class="auto-run-time micro">{when(r.at, now)}</span>
            <span class="auto-run-result">{RESULT_LABEL[r.result]}{r.missed !== undefined ? ", late" : ""}{r.by === "manual" ? ", started by hand" : r.by === "cli" ? ", from the terminal" : ""}</span>
            {r.note ? <span class="auto-run-note" title={r.note}>{r.note}</span> : null}
            {r.chatId ? <ChatLink chatId={r.chatId} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
