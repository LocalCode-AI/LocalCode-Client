import { Subagents } from "./Subagents";
import type { JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SkillRow, SkillScope } from "../acp/types";
import { activeId, agentStatus, chats, page } from "../state/app";
import { chatKind } from "../state/group";
import {
  askDelete, closeSkill, closeSkillAsking, deleteSkill, discardDraft, dropAsk, editDraft, escapeSkills, groupSkills, loadSkills,
  openSkill, openSkills, readOnlyLine, saveSkill, skillDraft, skillFocus, skills, skillsCwd, skillsError, skillsLoaded, skillsSkipped,
  skillsTrusted, toggleSkill, type SkillDraft,
} from "../state/skills";
import { baseName, inTauri } from "./files";
import { Icon } from "./Icon";
import { Collapse, Roll, usePageIn } from "./motion";
import { Segments } from "./Segments";
import { PageHead } from "./TitleBar";

const DESCRIPTION_MAX = 1024;
const SCOPE_LABEL: Record<SkillScope, string> = { user: "Your skills", project: "This project" };

const isField = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement && t.matches("input, textarea") && Boolean(t.closest(".skill-editor"));

/**
 * Escape inside the page, fields included (the window leaves inputs alone): the question or an
 * unchanged editor closes first, a changed draft only lets go of the field. What is left goes
 * to the window, which closes the page.
 */
function onPageKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
  const done = escapeSkills(isField(e.target));
  if (!done) return;
  e.preventDefault();
  if (done === "blur") (e.target as HTMLElement).blur();
}

/** Takes a focus request from the state (after Escape, a closed question or a delete). */
function useSkillFocus(page: { current: HTMLElement | null }): void {
  const want = skillFocus.value;
  useEffect(() => {
    const root = page.current;
    if (!want || !root) return;
    skillFocus.value = null;
    const rows = [...root.querySelectorAll<HTMLElement>(".skill-row[data-skill]")];
    const row = (name: string) => rows.find((r) => r.dataset.skill === name);
    const newButton = root.querySelector<HTMLElement>("[data-new-skill]");
    let el: HTMLElement | null | undefined;
    if (want.to === "delete") el = root.querySelector<HTMLElement>(".skill-row.is-open [data-delete]");
    else if (want.to === "new") el = newButton;
    else if (want.to === "row") el = row(want.name)?.querySelector<HTMLElement>(".skill-head");
    else {
      // The row is still drawn until the list reloads: its next row, or New skill after the last.
      const at = rows.findIndex((r) => r.dataset.skill === want.name);
      el = (at >= 0 ? rows[at + 1]?.querySelector<HTMLElement>(".skill-head") : null) ?? newButton;
    }
    el?.focus();
  }, [want]);
}

/** Skills replaces the chat column like Settings; Escape or the sidebar goes back. */
export function Skills(): JSX.Element {
  const enter = usePageIn();
  const root = useRef<HTMLElement>(null);
  // A quick chat has no folder, so no project skills: the user's own only.
  const open = chats.value.find((c) => c.id === activeId.value);
  const cwd = open && chatKind(open) === "code" ? open.cwd : undefined;
  const running = agentStatus.value.running;
  useEffect(() => { if (running) void loadSkills(cwd); }, [cwd, running]);
  useSkillFocus(root);

  const draft = skillDraft.value;
  const { user, project } = groupSkills(skills.value);
  // Rows of another folder never show under this one's name.
  const loaded = skillsLoaded.value && skillsCwd.value === (cwd ?? null);
  const trusted = loaded && skillsTrusted.value;

  return (
    <section ref={root} class={`chat settings-page skills-page${enter}`} aria-label="Skills" onKeyDown={onPageKey}>
      <PageHead>
        <div class="chat-head-title" data-tauri-drag-region />
        <button type="button" class="quiet-button" data-new-skill disabled={!running} onClick={() => openSkills(true)}>
          <Icon name="plus" /><span>New skill</span>
        </button>
        <button type="button" class="icon-button" aria-label="Close skills" title="Close skills (Esc)" onClick={() => (page.value = "chat")}>
          <Icon name="x" />
        </button>
      </PageHead>
      <div class="scroll">
        <div class="column settings skills">
          <h1 class="page-title">Skills</h1>
          {!running ? <p class="settings-none">Skills load once the agent is running.</p> : null}
          {running && skillsError.value ? <p class="set-error" role="alert">{skillsError.value}</p> : null}
          <Collapse open={Boolean(draft?.isNew)} fade>
            <section class="set-group skill-new" aria-label="New skill">
              <h2 class="set-group-name">New skill</h2>
              {draft?.isNew ? <Editor draft={draft} trusted={trusted && Boolean(cwd)} /> : null}
            </section>
          </Collapse>
          {loaded ? (
            <>
              <section class="set-group" aria-label={SCOPE_LABEL.user} style={{ "--i": 0 }}>
                <h2 class="set-group-name">{SCOPE_LABEL.user}</h2>
                {user.length ? user.map((r) => <Item key={r.name} row={r} draft={draft} />) : <p class="set-list-none">No skills yet. New skill adds one.</p>}
              </section>
              {cwd && trusted ? (
                <section class="set-group" aria-label={SCOPE_LABEL.project} style={{ "--i": 1 }}>
                  <h2 class="set-group-name" title={cwd}>{SCOPE_LABEL.project} <span class="skill-folder">{baseName(cwd)}</span></h2>
                  {project.length ? project.map((r) => <Item key={r.name} row={r} draft={draft} />) : <p class="set-list-none">No skills in this folder yet.</p>}
                </section>
              ) : cwd ? (
                <p class="skill-trust set-group" style={{ "--i": 1 }} title={cwd}>Trust this folder to use its skills.</p>
              ) : null}
              <Skipped />
            </>
          ) : null}
          {running ? <Subagents cwd={cwd ?? null} /> : null}
        </div>
      </div>
    </section>
  );
}

/** One skill: name, description and switch; a click opens it in place. */
function Item({ row, draft }: { row: SkillRow; draft: SkillDraft | null }): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const open = Boolean(draft && !draft.isNew && draft.name === row.name);
  const nameId = useId();
  const editorId = useId();
  const toggle = async () => { setError(await toggleSkill(row.name, !row.enabled)); };
  const click = async () => {
    if (open) return closeSkillAsking();
    setError(await openSkill(row));
  };

  return (
    <div class={`set-row skill-row${open ? " is-open" : ""}${row.enabled ? "" : " is-off"}`} data-skill={row.name}>
      <div class="set-text">
        <button type="button" class="skill-head" aria-expanded={open} aria-controls={editorId} onClick={() => void click()}>
          <span class="skill-name" id={nameId}>{row.name}<Icon name="chevron-right" size={14} /></span>
          <span class="skill-desc">{row.description}</span>
        </button>
        {row.warnings.map((w) => <span key={w} class="skill-warning">{w}</span>)}
        {error ? <span class="set-error" role="alert">{error}</span> : null}
      </div>
      <div class="set-control">
        <button
          type="button" role="switch" aria-checked={row.enabled} aria-labelledby={nameId} title={row.enabled ? "On" : "Off"}
          class={`switch${row.enabled ? " is-on" : ""}`} onClick={() => void toggle()}
        >
          <span class="switch-knob" />
        </button>
      </div>
      <Collapse open={open} id={editorId}>
        {draft && open ? <Editor draft={draft} trusted={false} /> : null}
      </Collapse>
    </div>
  );
}

/** The files the agent could not read: one quiet line that opens to the paths and reasons. */
function Skipped(): JSX.Element | null {
  const list = skillsSkipped.value;
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!list.length) return null;
  const n = list.length;
  return (
    <div class={`skill-skipped${open ? " is-open" : ""}`}>
      <button type="button" class="skill-skipped-head" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        <Icon name="chevron-right" size={14} />
        <span>{n === 1 ? "1 skill file could not be read" : `${n} skill files could not be read`}</span>
      </button>
      <Collapse open={open} id={listId}>
        <ul class="set-list skill-skipped-list">
          {list.map((k) => (
            <li key={k.path}>
              <span class="set-path" title={k.path}>{k.path}</span>
              <span class="skill-skipped-reason">{k.reason}</span>
            </li>
          ))}
        </ul>
      </Collapse>
    </div>
  );
}

/** The editor for a new or an existing skill; a skill LocalCode cannot edit opens read-only. */
function Editor({ draft, trusted }: { draft: SkillDraft; trusted: boolean }): JSX.Element {
  const id = useId();
  const question = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const busy = draft.busy;
  const count = draft.description.length;
  const ask = draft.ask?.kind ?? null;

  // The instructions field grows with its text, so the page scrolls instead of the field.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft.body, draft.editable]);
  // A new skill starts at its name.
  useEffect(() => { if (draft.isNew) name.current?.focus(); }, []);
  // A question starts on its safe answer (Cancel, Keep editing), so Enter alone never loses anything.
  // "Keep editing" goes back to the form's Save; Cancel on the delete question goes back to Delete (skillFocus).
  const lastAsk = useRef(ask);
  useEffect(() => {
    if (ask) question.current?.querySelector<HTMLElement>("button:last-child")?.focus();
    else if (lastAsk.current === "discard") form.current?.querySelector<HTMLElement>("button[type=submit]")?.focus();
    lastAsk.current = ask;
  }, [ask]);

  const showFolder = async () => {
    if (!draft.path) return;
    if (!inTauri()) return editDraft({ error: "Showing the folder needs the desktop app." });
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(draft.path);
    } catch {
      editDraft({ error: "Could not show the folder." });
    }
  };
  const folderButton = draft.path ? (
    <button type="button" class="button-quiet" title={draft.path} onClick={() => void showFolder()}>
      <Icon name="folder" /><span>Show folder</span>
    </button>
  ) : null;

  if (!draft.editable) {
    return (
      <div class="skill-editor is-readonly">
        <p class="skill-readonly">{readOnlyLine(draft)}</p>
        <pre class="skill-body">{draft.body}</pre>
        {draft.error ? <p class="set-error" role="alert">{draft.error}</p> : null}
        <div class="skill-actions">{folderButton}</div>
      </div>
    );
  }

  return (
    <form
      ref={form} class="skill-editor" aria-busy={busy || undefined}
      onSubmit={(e) => { e.preventDefault(); void saveSkill(draft); }}
    >
      {draft.isNew ? (
        <label class="skill-field">
          <span class="set-label">Name</span>
          <input
            class="set-input skill-input mono" value={draft.name} maxLength={64} spellcheck={false} autoComplete="off"
            placeholder="review-pr" disabled={busy} aria-describedby={`${id}-name`}
            ref={name} onInput={(e) => editDraft({ name: e.currentTarget.value })}
          />
          <span class="set-hint" id={`${id}-name`}>Lowercase letters, digits and hyphens. Type it after / to use the skill.</span>
        </label>
      ) : null}
      {draft.isNew && trusted ? (
        <div class="skill-field">
          <span class="set-label" id={`${id}-scope`}>Keep it in</span>
          <Segments
            choices={["user", "project"]} cur={draft.scope} labelId={`${id}-scope`}
            labelOf={(c) => SCOPE_LABEL[c as SkillScope]} pick={(c) => editDraft({ scope: c as SkillScope })}
          />
        </div>
      ) : null}
      <label class="skill-field">
        <span class="skill-field-head">
          <span class="set-label">Description</span>
          <span class={`skill-count${count > DESCRIPTION_MAX ? " is-over" : ""}`} id={`${id}-count`}>{count} / {DESCRIPTION_MAX}</span>
        </span>
        <textarea
          class="skill-text" rows={2} value={draft.description} disabled={busy} aria-describedby={`${id}-count`}
          placeholder="When LocalCode should use this skill"
          onInput={(e) => editDraft({ description: e.currentTarget.value })}
        />
      </label>
      <label class="skill-field">
        <span class="set-label">Instructions</span>
        <textarea
          ref={body} class="skill-text is-code" value={draft.body} disabled={busy} spellcheck={false}
          placeholder="What to do, step by step"
          onInput={(e) => editDraft({ body: e.currentTarget.value })}
        />
      </label>
      {draft.error ? <p class="set-error" role="alert">{draft.error}</p> : null}
      {ask === "delete" ? (
        <div class="skill-actions" ref={question}>
          <span class="skill-question">Delete this skill?</span>
          <button type="button" class="button-quiet danger" onClick={() => void deleteSkill(draft.name, draft.scope)}>Delete</button>
          <button type="button" class="button-quiet" onClick={dropAsk}>Cancel</button>
        </div>
      ) : ask === "discard" ? (
        <div class="skill-actions" ref={question}>
          <span class="skill-question">Discard your changes?</span>
          <button type="button" class="button-quiet danger" onClick={() => void discardDraft()}>Discard</button>
          <button type="button" class="button-quiet" onClick={dropAsk}>Keep editing</button>
        </div>
      ) : (
        <div class="skill-actions">
          <button type="submit" class="button-primary" disabled={busy}><Roll>Save</Roll></button>
          <button type="button" class="button-quiet" onClick={closeSkill}>Cancel</button>
          <span class="skill-spacer" />
          {folderButton}
          {draft.isNew ? null : <button type="button" class="button-quiet danger" data-delete disabled={busy} onClick={askDelete}>Delete</button>}
        </div>
      )}
    </form>
  );
}
