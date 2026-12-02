import type { JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import {
  COLOR_HINT, COLOR_KEYS, COLOR_LABEL, contrastIssues, customThemes, normalizeHex, ratioText, SURFACE_LABEL,
  type ColorKey, type CustomTheme,
} from "../state/customThemes";
import {
  activeCustom, createTheme, customChoice, deleteTheme, duplicateTheme, importTheme, renameTheme, setTheme, setThemeColor, setThemeSnow,
  THEME_LABEL, THEMES, type Theme,
} from "../state/theme";
import { Icon } from "./Icon";
import { Collapse } from "./motion";
import { MenuButton } from "./Picker";
import { exportThemeFile, pickThemeFile } from "./themeFiles";

// Settings > Interface > Appearance, below the built-in themes: your own. One of them in use opens
// its editor in place, hanging from the list on a thread: name, the colours that matter, a
// contrast check with a fix, snowfall, and duplicate, export, delete. Every change shows at once
// on the real app; "Peek" hides the dialog while held, to see it whole.

type Note = { text: string; tone: "note" | "error" } | null;

/** Your themes, a row of Appearance: new, import, and the list with the editor of the one in use. */
export function YourThemes(): JSX.Element {
  const list = customThemes.value;
  const active = activeCustom.value;
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const made = (r: CustomTheme | string) => setNote(typeof r === "string" ? { text: r, tone: "error" } : null);
  const doImport = async () => {
    const r = await pickThemeFile();
    if (!r) return;
    if (!r.ok) return setNote({ text: r.error, tone: "error" });
    const t = importTheme(r.text ?? "");
    setNote(typeof t === "string" ? { text: t, tone: "error" } : { text: `Imported ${t.name}.`, tone: "note" });
  };

  return (
    <div class="set-row theme-row" data-setting="customThemes">
      <div class="set-text">
        <span class="set-label" id="set-custom-themes">Your themes</span>
        <span class="set-hint">Start from Dark, Light or Winter and pick your own colours.</span>
        {note ? <span class={note.tone === "error" ? "set-error" : "set-note"} role={note.tone === "error" ? "alert" : "status"}>{note.text}</span> : null}
      </div>
      <div class="set-control">
        <button type="button" class="button-quiet" onClick={() => void doImport()}>Import</button>
        <MenuButton
          open={menu} setOpen={setMenu} label="New theme" title="New theme from a built-in one" class="button-quiet theme-new"
          place="below-right" items={THEMES.map((b) => ({ id: b, label: `From ${THEME_LABEL[b]}` }))}
          onPick={(it) => made(createTheme(it.id as Theme))}
        >
          <Icon name="plus" size={14} /><span>New theme</span>
        </MenuButton>
      </div>
      {list.length ? (
        <ul class="set-list theme-list" aria-labelledby="set-custom-themes">
          {list.map((t) => {
            const on = active?.id === t.id;
            return (
              <li key={t.id} class={on ? "is-on" : undefined}>
                <button
                  type="button" class="theme-pick" aria-pressed={on} title={on ? "In use" : `Use ${t.name}`}
                  onClick={() => { if (!on) { setNote(null); setTheme(customChoice(t.id)); } }}
                >
                  <Swatch t={t} />
                  <span class="theme-name">{t.name}</span>
                  <span class="theme-base">from {THEME_LABEL[t.base]}</span>
                </button>
                <Collapse open={on}>{on ? <Editor t={t} onNote={setNote} /> : null}</Collapse>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="set-list-none">None yet. A new theme starts as a copy of a built-in one.</p>
      )}
    </div>
  );
}

/** A theme at a glance: its ground, with its text and accents as knots on it. */
function Swatch({ t }: { t: CustomTheme }): JSX.Element {
  const c = t.colors;
  return (
    <span class="theme-swatch" aria-hidden="true" style={{ background: c.bg, borderColor: c.border }}>
      {[c.text, c.blue, c.green, c.brass, c.red].map((color, i) => <span key={i} class="theme-knot" style={{ background: color }} />)}
    </span>
  );
}

function Editor({ t, onNote }: { t: CustomTheme; onNote: (n: Note) => void }): JSX.Element {
  const id = useId();
  const issues = contrastIssues(t.colors);
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asking) question.current?.querySelector<HTMLElement>("button:last-child")?.focus(); }, [asking]);

  const doExport = async () => {
    const r = await exportThemeFile(t);
    if (!r) return;
    onNote(r.ok ? { text: r.path ? `Saved to ${r.path}` : `Saved ${t.name}.`, tone: "note" } : { text: r.error, tone: "error" });
  };

  return (
    <div class="theme-editor" aria-label={`Edit ${t.name}`} role="group">
      <NameField t={t} />
      <div class="theme-colors" role="group" aria-label="Colours">
        {COLOR_KEYS.map((key) => <ColorRow key={key} t={t} k={key} />)}
      </div>
      <div class={`theme-check${issues.length ? " has-issues" : ""}`} role="status" aria-live="polite">
        {issues.length ? issues.map((x) => (
          <p key={x.key} class="theme-issue">
            <span>
              {COLOR_LABEL[x.key]} reads {ratioText(x.ratio)} on {SURFACE_LABEL[x.on]}, below AA (4.5:1).
              {x.suggestion ? null : " Make the background and surfaces lighter or darker apart from it."}
            </span>
            {x.suggestion ? (
              <button type="button" class="text-button theme-fix" onClick={() => setThemeColor(t.id, x.key, x.suggestion!)}>
                <span class="theme-dot" aria-hidden="true" style={{ background: x.suggestion }} />Use {x.suggestion}
              </button>
            ) : null}
          </p>
        )) : <p class="theme-ok"><Icon name="check" size={14} /><span>All text passes AA contrast.</span></p>}
      </div>
      <div class="theme-field theme-snow">
        <div class="set-text">
          <span class="set-label" id={`${id}-snow`}>Snowfall</span>
          <span class="set-hint">Flakes drift around your pointer with this theme. Off with animations off.</span>
        </div>
        <button
          type="button" role="switch" aria-checked={t.snow} aria-labelledby={`${id}-snow`}
          class={`switch${t.snow ? " is-on" : ""}`} onClick={() => setThemeSnow(t.id, !t.snow)}
        >
          <span class="switch-knob" />
        </button>
      </div>
      {asking ? (
        <div class="theme-actions" ref={question}>
          <span class="theme-question">Delete {t.name}?</span>
          <button type="button" class="button-quiet danger" onClick={() => deleteTheme(t.id)}>Delete</button>
          <button type="button" class="button-quiet" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      ) : (
        <div class="theme-actions">
          <Peek />
          <span class="theme-spacer" />
          <button type="button" class="button-quiet" onClick={() => { const r = duplicateTheme(t.id); onNote(typeof r === "string" ? { text: r, tone: "error" } : null); }}>Duplicate</button>
          <button type="button" class="button-quiet" onClick={() => void doExport()}>Export</button>
          <button type="button" class="button-quiet danger" onClick={() => setAsking(true)}>Delete</button>
        </div>
      )}
    </div>
  );
}

/** The name: saved on Enter or when you leave the field; Escape puts it back. */
function NameField({ t }: { t: CustomTheme }): JSX.Element {
  const id = useId();
  const [text, setText] = useState(t.name);
  useEffect(() => setText(t.name), [t.name, t.id]);
  const save = () => setText(renameTheme(t.id, text) ?? t.name);
  return (
    <div class="theme-field">
      <label class="set-label" for={`${id}-name`}>Name</label>
      <input
        id={`${id}-name`} class="set-input theme-name-input" value={text} maxLength={40} spellcheck={false} autoComplete="off"
        onInput={(e) => setText(e.currentTarget.value)} onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); save(); }
          else if (e.key === "Escape" && text !== t.name) { e.preventDefault(); setText(t.name); }
        }}
      />
    </div>
  );
}

/** A typed hex value, with or without its #. */
const parseHex = (v: string) => {
  const s = v.trim();
  return normalizeHex(s.startsWith("#") ? s : `#${s}`);
};

/** One colour: the system's colour picker behind a swatch, and its hex value to type. */
function ColorRow({ t, k }: { t: CustomTheme; k: ColorKey }): JSX.Element {
  const id = useId();
  const stored = t.colors[k];
  const [text, setText] = useState(stored);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(stored); setBad(false); }, [stored]);
  // A full six-digit value shows at once; a short one (#abc) when you leave the field.
  const type = (v: string) => {
    setText(v);
    setBad(false);
    const hex = /^\s*#?[0-9a-f]{6}\s*$/i.test(v) ? parseHex(v) : null;
    if (hex && hex !== stored) setThemeColor(t.id, k, hex);
  };
  const leave = () => {
    const hex = parseHex(text);
    if (hex) { setText(hex); if (hex !== stored) setThemeColor(t.id, k, hex); setBad(false); }
    else setBad(true);
  };
  return (
    <div class="theme-color" data-color={k}>
      <label class="theme-well" title={`Pick ${COLOR_LABEL[k].toLowerCase()}`} style={{ background: stored }}>
        <input
          type="color" class="theme-picker" value={stored.toLowerCase()} aria-label={`${COLOR_LABEL[k]}, colour picker`}
          onInput={(e) => setThemeColor(t.id, k, normalizeHex(e.currentTarget.value) ?? stored)}
        />
      </label>
      <div class="set-text">
        <span class="set-label" id={`${id}-l`}>{COLOR_LABEL[k]}</span>
        <span class="set-hint">{COLOR_HINT[k]}</span>
        {bad ? <span class="set-error" role="alert">Use a hex colour like #5FA8FF.</span> : null}
      </div>
      <input
        class="set-input theme-hex mono" value={text} maxLength={9} spellcheck={false} autoComplete="off"
        aria-labelledby={`${id}-l`} aria-invalid={bad || undefined}
        onInput={(e) => type(e.currentTarget.value)} onBlur={leave}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); leave(); }
          else if (e.key === "Escape" && text !== stored) { e.preventDefault(); setText(stored); setBad(false); }
        }}
      />
    </div>
  );
}

/** Held down (pointer, Space or Enter), the dialog steps aside to show the app in the theme. */
function Peek(): JSX.Element {
  const set = (on: boolean) => document.documentElement.classList.toggle("theme-peek", on);
  useEffect(() => () => set(false), []);
  return (
    <button
      type="button" class="button-quiet theme-peek-button" title="Hold to see the app without this dialog"
      onPointerDown={() => set(true)} onPointerUp={() => set(false)} onPointerLeave={() => set(false)} onPointerCancel={() => set(false)}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); set(true); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") set(false); }} onBlur={() => set(false)}
    >
      Hold to peek
    </button>
  );
}
