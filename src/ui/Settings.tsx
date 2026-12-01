import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SettingView } from "../acp/types";
import { version as appVersion } from "../../package.json";
import {
  activeId, agentVersions, bundledAgentCommit, chats, chatState, completeFiles, markVersionNoticeShown, models, page, reloadModels, send, setModel, setSetting, settings, versionNotice,
} from "../state/app";
import { chatKind } from "../state/group";
import { focusSetting } from "../state/ui";
import { checkNow, updateStatus, type UpdateStatus } from "../state/update";
import { baseName, inTauri } from "./files";
import { Icon } from "./Icon";
import { usePageIn } from "./motion";
import { MenuButton, type PickItem } from "./Picker";
import { Segments } from "./Segments";
import { PageHead } from "./TitleBar";

// Terminal-only: the app has its own mouse handling.
const TUI_ONLY = new Set(["mouse"]);
// The agent's hints for actions describe the terminal's keys; toolMode's starts in lower case.
const HINT: Record<string, string> = {
  model: "Pick one of the models on the server",
  toolMode: "Auto uses the server's tool API when the model supports it",
};
const CHOICE_LABEL: Record<string, string> = { lmstudio: "LM Studio", ollama: "Ollama" };
// What the agent reads as project rules, in its order.
const RULE_FILES = ["LOCALCODE.md", "AGENTS.md"];
const SEGMENTS_MAX = 4;

export const sentenceCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const choiceLabel = (c: string) => CHOICE_LABEL[c] ?? sentenceCase(c);
export const shownSettings = (list: SettingView[]) => list.filter((s) => !TUI_ONLY.has(s.id));

export function desktopHint(s: SettingView): string {
  const hint = HINT[s.id] ?? (s.kind === "action" ? s.hint.replace(/\.?\s*Enter\b.*$/, "") : s.hint);
  // A number field shows its range, since the agent keeps values inside it.
  if (s.kind === "number" && s.min !== undefined && s.max !== undefined) return `${hint}, ${s.min} to ${s.max}`;
  return hint;
}

/** Settings replaces the chat column; Escape or the sidebar goes back. */
export function Settings(): JSX.Element {
  const payload = settings.value;
  const scroller = useRef<HTMLDivElement>(null);
  const list = shownSettings(payload?.settings ?? []);
  const enter = usePageIn();

  // The palette may send us to one setting.
  const target = focusSetting.value;
  useEffect(() => {
    if (!target || !payload) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-setting="${target}"]`);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLElement>("button, input, select")?.focus();
    focusSetting.value = null;
  }, [target, payload]);

  return (
    <section class={`chat settings-page${enter}`} aria-label="Settings">
      <PageHead>
        {/* The title is the page's own, in the display serif; the row keeps its place for dragging. */}
        <div class="chat-head-title" data-tauri-drag-region />
        <button type="button" class="icon-button" aria-label="Close settings" title="Close settings (Esc)" onClick={() => (page.value = "chat")}>
          <Icon name="x" />
        </button>
      </PageHead>
      <div class="scroll" ref={scroller}>
        <div class="column settings">
          <h1 class="page-title">Settings</h1>
          {!payload ? <p class="settings-none">Settings load once the agent is running.</p> : null}
          {(payload?.groups ?? []).filter((g) => list.some((s) => s.group === g)).map((g, i) => {
            const rows = list.filter((s) => s.group === g);
            return (
              <section key={g} class="set-group" aria-label={g} style={{ "--i": i }}>
                <h2 class="set-group-name">{g}</h2>
                {rows.map((s) => <Row key={s.id} s={s} />)}
              </section>
            );
          })}
          <About />
        </div>
      </div>
    </section>
  );
}

/** The last group: which app and which agent this is, and the version notice while it stands. */
function About(): JSX.Element {
  const { running, expected } = agentVersions.value;
  const agent = !running ? "Not known yet" : expected && expected !== running ? `${running}, built for ${expected}` : running;
  const notice = versionNotice.value;
  // Read here, the notice has been seen as much as in its banner.
  useEffect(() => { if (notice) markVersionNoticeShown(); }, [notice]);
  return (
    <section class="set-group about" aria-label="About">
      <h2 class="set-group-name">About</h2>
      <div class="set-row">
        <span class="set-label">LocalCode Desktop</span>
        <span class="set-value micro">{appVersion}</span>
      </div>
      <div class="set-row">
        <span class="set-label">Agent</span>
        <span class="set-value micro">{agent}</span>
      </div>
      {bundledAgentCommit ? (
        <div class="set-row">
          <span class="set-label">Agent commit</span>
          <span class="set-value micro" title={bundledAgentCommit}>{shortCommit(bundledAgentCommit)}</span>
        </div>
      ) : null}
      <UpdateRow />
      {notice ? <p class="set-note about-note">{notice}</p> : null}
    </section>
  );
}

function updateLine(s: UpdateStatus): string {
  switch (s.kind) {
    case "idle": return "Not checked yet";
    case "checking": return "Looking for a newer version";
    case "upToDate": return `LocalCode is up to date (v${s.version})`;
    case "available": return `v${s.version} is available`;
    case "notSetUp": return "Updates are not set up for this build.";
    case "error": return s.message;
  }
}

/** The app's own update: what the last check found, and a check on request. */
function UpdateRow(): JSX.Element {
  const s = updateStatus.value;
  return (
    <div class="set-row about-update">
      <div class="set-text" role="status">
        <span class="set-label">Updates</span>
        <span class={s.kind === "error" ? "set-error" : "set-hint"}>{updateLine(s)}</span>
      </div>
      {s.kind !== "notSetUp" ? (
        <div class="set-control">
          <button type="button" class="button-quiet" disabled={s.kind === "checking"} onClick={() => void checkNow()}>
            {s.kind === "checking" ? "Checking" : "Check for updates"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** A commit as a short SHA; a build with local changes (`-dirty`) says so in words. */
function shortCommit(commit: string): string {
  const dirty = commit.endsWith("-dirty");
  const sha = (dirty ? commit.slice(0, -"-dirty".length) : commit).slice(0, 7);
  return dirty ? `${sha} (local build)` : sha;
}

type Save = (value: unknown) => Promise<string | null>;

function Row({ s }: { s: SettingView }): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Resolves with the agent's refusal (also shown under the row) or null.
  const save: Save = async (value) => {
    const e = await setSetting(s.id, value);
    setError(e);
    setNote(null);
    return e;
  };
  const label = sentenceCase(s.label);
  const hint = desktopHint(s);
  const labelId = `set-${s.id}`;

  return (
    <div class="set-row" data-setting={s.id}>
      <div class="set-text">
        <span class="set-label" id={labelId}>{label}</span>
        {hint ? <span class="set-hint">{hint}</span> : null}
        {error ? <span class="set-error" role="alert">{error}</span> : null}
        {note && !error ? <span class="set-note" role="status">{note}</span> : null}
      </div>
      <div class="set-control">
        <Control s={s} label={label} labelId={labelId} save={save} setError={setError} setNote={setNote} />
      </div>
      {s.id === "trusted" ? <Trusted s={s} save={save} /> : null}
    </div>
  );
}

interface ControlProps {
  s: SettingView;
  label: string;
  labelId: string;
  save: Save;
  setError: (e: string | null) => void;
  setNote: (n: string | null) => void;
}

function Control({ s, label, labelId, save, setError, setNote }: ControlProps): JSX.Element | null {
  // Shown at once; the agent's answer replaces it, or a refusal puts the old value back.
  const [pending, setPending] = useState<string | boolean | null>(null);
  const change = (v: string | boolean) => { setPending(v); void save(v).finally(() => setPending(null)); };

  switch (s.kind) {
    case "toggle": {
      const on = pending === null ? Boolean(s.on) : Boolean(pending);
      return (
        <button
          type="button" role="switch" aria-checked={on} aria-labelledby={labelId}
          class={`switch${on ? " is-on" : ""}`} onClick={() => change(!on)}
        >
          <span class="switch-knob" />
        </button>
      );
    }
    case "choice": {
      const choices = s.choices ?? [];
      const cur = String(pending ?? s.raw ?? s.value);
      if (choices.length > SEGMENTS_MAX) {
        return (
          <select class="set-select" aria-labelledby={labelId} value={cur} onChange={(e) => change(e.currentTarget.value)}>
            {choices.map((c) => <option key={c} value={c}>{choiceLabel(c)}</option>)}
          </select>
        );
      }
      return <Segments choices={choices} cur={cur} labelId={labelId} pick={change} labelOf={choiceLabel} />;
    }
    case "number":
    case "text":
      return <Field s={s} labelId={labelId} save={save} setError={setError} setNote={setNote} />;
    case "action":
      if (s.id === "model") return <ModelAction s={s} label={label} />;
      if (s.id === "rules") return <RulesAction setError={setError} />;
      return <span class="set-value">{sentenceCase(s.value)}</span>;
    default:
      return null;
  }
}

/** The stored value as the field shows it. */
const storedText = (s: SettingView | undefined) => (s ? String(s.raw ?? s.value) : "");

const parseNumber = (text: string) => (text.trim() ? Number(text.trim().replace(",", ".")) : NaN);

/** The field's number moved one step (ArrowUp/ArrowDown), kept inside the range, with the step's precision. */
export function stepNumber(text: string, dir: 1 | -1, s: SettingView): string {
  const step = s.step ?? 1;
  const now = parseNumber(text);
  const from = Number.isFinite(now) ? now : Number(s.raw ?? s.value);
  const next = Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, from + dir * step));
  const decimals = (String(step).split(".")[1] ?? "").length;
  return String(Number(next.toFixed(decimals)));
}

/** What to say when the agent stored something else than was asked for because of the range. */
function clampNote(asked: number, s: SettingView): string | null {
  if (s.max !== undefined && asked > s.max) return `Kept at ${s.max}, the maximum.`;
  if (s.min !== undefined && asked < s.min) return `Kept at ${s.min}, the minimum.`;
  return null;
}

/**
 * Saved on Enter or when it loses focus; Escape puts the stored value back.
 * Numbers are text fields with spinbutton keys: a number input follows the system locale and would turn 0.1 into 0,1.
 */
export function Field({ s, labelId, save, setError, setNote }: {
  s: SettingView; labelId: string; save: Save; setError: (e: string | null) => void; setNote: (n: string | null) => void;
}): JSX.Element {
  const stored = storedText(s);
  const [draft, setDraft] = useState(stored);
  const dropped = useRef(false);
  const number = s.kind === "number";
  useEffect(() => setDraft(stored), [stored]);

  const commit = (value: string) => {
    if (dropped.current) { dropped.current = false; return; }
    const text = value.trim();
    if (text === stored) return;
    const asked = number ? parseNumber(text) : NaN;
    if (number && !Number.isFinite(asked)) { setError("Enter a number."); setDraft(stored); return; }
    void save(number ? asked : text).then((refused) => {
      // The agent may clamp or round the value, so show what it stored.
      setDraft(storedText(settings.value?.settings.find((x) => x.id === s.id)));
      if (!refused && number) setNote(clampNote(asked, s));
    });
  };

  const onKeyDown = (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
    if (e.key === "Enter") { e.preventDefault(); commit(e.currentTarget.value); }
    else if (e.key === "Escape") { e.preventDefault(); dropped.current = true; setDraft(stored); e.currentTarget.blur(); }
    else if (number && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      setDraft(stepNumber(e.currentTarget.value, e.key === "ArrowUp" ? 1 : -1, s));
    }
  };

  const now = parseNumber(draft);
  return (
    <input
      type="text" class={`set-input${number ? " is-number" : ""}`} aria-labelledby={labelId} value={draft} spellcheck={false}
      {...(number ? {
        inputMode: "decimal" as const, role: "spinbutton",
        "aria-valuemin": s.min, "aria-valuemax": s.max, "aria-valuenow": Number.isFinite(now) ? now : Number(stored),
      } : {})}
      onInput={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => commit(e.currentTarget.value)}
      onKeyDown={onKeyDown}
    />
  );
}

function ModelAction({ s, label }: { s: SettingView; label: string }): JSX.Element {
  const [open, setOpen] = useState(false);
  const ml = models.value;
  const current = ml?.current ?? s.value;
  const items: PickItem[] = (ml?.models ?? []).map((m) => ({ id: m, label: m, checked: m === current }));
  return (
    <MenuButton
      open={open} setOpen={(v) => { setOpen(v); if (v) void reloadModels(); }}
      items={items} onPick={(it) => void setModel(it.id)} label={`${label}: ${current}`} title="Pick a model"
      class="model-button" place="below-right" empty="No models found. Is the model server running?"
    >
      <span class="model-name">{current || "None"}</span>
    </MenuButton>
  );
}

/** The folders with a remove button each; the agent only accepts a smaller list, and its refusal shows under the row. */
function Trusted({ s, save }: { s: SettingView; save: Save }): JSX.Element | null {
  // Agents that do not send the folders only show how many there are.
  if (!s.list) return null;
  if (!s.list.length) return <p class="set-list-none">No trusted folders yet. "Always allow in this folder" adds one.</p>;
  return (
    <ul class="set-list" aria-label="Trusted folders">
      {s.list.map((p) => (
        <li key={p}>
          <span class="set-path" title={p}>{p}</span>
          <button
            type="button" class="icon-button" aria-label={`Remove ${p}`} title="Remove"
            onClick={() => void save(s.list!.filter((x) => x !== p))}
          >
            <Icon name="x" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The open chat's project rules: opened in the system editor when the file exists,
 * otherwise created with /init in the chat itself, where its turn and permission prompt can be seen.
 */
function RulesAction({ setError }: { setError: (e: string | null) => void }): JSX.Element {
  const id = activeId.value;
  const chat = chats.value.find((c) => c.id === id);
  // undefined while looking, null when the folder has none.
  const [file, setFile] = useState<string | null | undefined>(undefined);

  // A quick chat has no folder, so it has no rules to look for.
  const quick = !!chat && chatKind(chat) === "chat";
  useEffect(() => {
    setFile(undefined);
    if (!chat || quick) return;
    let live = true;
    void findRules(chat.cwd).then((name) => { if (live) setFile(name ?? null); });
    return () => { live = false; };
  }, [chat?.cwd]);

  if (!chat) return <span class="set-value">Open a chat to see its rules</span>;
  if (quick) return <span class="set-value">Open a project chat to see its rules.</span>;

  if (file === null) {
    const create = () => {
      if (chatState(chat.id).value.running) return setError("Wait for the running task to finish, then try again.");
      setError(null);
      page.value = "chat";
      void send("/init");
    };
    return (
      <>
        <span class="set-value">No rules yet</span>
        <button type="button" class="button-quiet" title={chat.cwd} onClick={create}>Create with /init</button>
      </>
    );
  }

  const open = async () => {
    if (!file) return;
    if (!inTauri()) return setError("Opening files needs the desktop app.");
    setError(null);
    try {
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(`${chat.cwd.replace(/[\\/]+$/, "")}${chat.cwd.includes("\\") ? "\\" : "/"}${file}`);
    } catch {
      setError(`Could not open ${file}. Check that your system has an app for Markdown files.`);
    }
  };

  return (
    <button type="button" class="button-quiet" disabled={file === undefined} title={`${chat.cwd} (${baseName(chat.cwd)})`} onClick={() => void open()}>
      {file ? `Open ${file}` : "Open rules"}
    </button>
  );
}

async function findRules(cwd: string): Promise<string | undefined> {
  for (const name of RULE_FILES) {
    if ((await completeFiles(cwd, name)).includes(name)) return name;
  }
  return undefined;
}
