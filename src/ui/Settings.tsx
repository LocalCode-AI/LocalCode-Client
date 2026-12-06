import { arranging, layout } from "../state/layout";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SettingView } from "../acp/types";
import { version as appVersion } from "../../package.json";
import {
  activeId, agentVersions, bundledAgentCommit, chats, chatState, completeFiles, markVersionNoticeShown, models, page, reloadModels, send, setModel, setSetting, settings, versionNotice,
} from "../state/app";
import { chatKind } from "../state/group";
import { focusComposer, focusSetting } from "../state/ui";
import { checkNow, updateStatus, type UpdateStatus } from "../state/update";
import { display, needsRestart, restartApp, setGpu } from "../state/display";
import { activeCustom, setSnow, setTheme, snow, theme, THEME_LABEL, THEMES, type Theme } from "../state/theme";
import { notificationsOn, setNotifications } from "../state/notify";
import { requestTour } from "../state/tour";
import { baseName, inTauri } from "./files";
import { Icon } from "./Icon";
import { HooksAction, HooksList } from "./Hooks";
import { McpAction, McpList } from "./McpServers";
import { MemoryAction, MemoryList } from "./Memory";
import { PermissionRules } from "./PermissionRules";
import { MenuButton, type PickItem } from "./Picker";
import { Segments } from "./Segments";
import { ConnectionTest } from "./ConnectionTest";
import { YourThemes } from "./Themes";
import { QUICK_WORDS, QuickEntrySettings } from "./QuickEntrySettings";
import { TRAY_WORDS, TraySettings } from "./TraySettings";
import { APPEARANCE, buildSections, DESKTOP, MORE, namesSection, OVERVIEW, searchSections, sectionOf, subGroups, VOICE } from "./settingsSections";
import { sectionSummary, SettingsOverview } from "./SettingsOverview";
import { voiceBuiltin, voiceOwnServer } from "../state/voice";

// Terminal-only: the app has its own mouse handling and its own themes (Appearance); vim keys and the
// status line under the prompt are the terminal's.
const TUI_ONLY = new Set(["mouse", "bell", "theme", "vimMode", "statusLine", "statusLineCommand"]);
// The agent's hints for actions describe the terminal's keys; toolMode's starts in lower case.
const HINT: Record<string, string> = {
  model: "Pick one of the models on the server",
  toolMode: "Auto uses the server's tool API when the model supports it",
  // The field below the list shows an example; a code example in the hint would wrap mid-word.
  permissions: "Allow, ask or deny by tool and command",
  // The terminal's way to add one is in the hint there; here the field below adds one.
  memory: "Your notes for every project and chat. A project's own rules win where they differ",
};
// An example in an empty field: where a Whisper server usually listens, the model a server takes by default.
const PLACEHOLDER: Record<string, string> = { "voice.url": "http://127.0.0.1:8080", "voice.model": "whisper-1" };
// Under "Permissions" the agent's "permission rules" are just the rules.
const LABEL: Record<string, string> = { permissions: "Rules" };
const CHOICE_LABEL: Record<string, string> = { lmstudio: "LM Studio", ollama: "Ollama", "openai-compatible": "OpenAI compatible", de: "German", en: "English" };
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

// What Tab may land on inside the dialog.
const FOCUSABLE = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])";
// These own their Escape (a model list, a menu), so it must not also close the dialog.
const OWN_ESCAPE = "[role=listbox], [role=menu], .picker";
// What may hold the focus while the dialog is open: the palette above it, the window's own buttons.
const ABOVE = ".palette, .win-controls";

// The section last looked at, while the app runs: settings opens where it was left.
let lastSection: string | null = null;

/**
 * Settings, a dialog over the app while `page` is "settings": the sections on the left, one at a
 * time on the right, and a search across all of them. `leaving` while it plays its closing animation.
 */
export function Settings({ leaving = false, onAnimationEnd }: { leaving?: boolean; onAnimationEnd?: (e: AnimationEvent) => void }): JSX.Element {
  const payload = settings.value;
  const list = shownSettings(payload?.settings ?? []);
  const sections = buildSections(payload?.groups ?? [], list);
  const [picked, setPicked] = useState<string | null>(() => sectionOf(sections, focusSetting.peek() ?? "") ?? lastSection ?? OVERVIEW);
  const current = sections.find((x) => x.id === picked) ?? sections[0];
  const [query, setQuery] = useState("");
  // Bumped on every switch of the right side, which then slides in; the first view comes with the dialog.
  const [moves, setMoves] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const before = useRef<Element | null>(document.activeElement);
  const gone = useRef(leaving);
  gone.current = leaving;

  const close = () => { page.value = "chat"; };
  const show = (id: string) => {
    lastSection = id;
    if (id === current.id && !query) return;
    setPicked(id);
    setQuery("");
    setMoves((n) => n + 1);
  };
  const searching = query.trim() !== "";
  const found = searching ? searchSections(sections, query, desktopHint) : [];
  // The app's own look is not an agent setting: the search finds it by these words.
  const lookFound = searching && (APPEARANCE_WORDS.test(query.trim()) || namesSection(APPEARANCE, query));
  const appNamed = searching && namesSection(DESKTOP, query);
  const notifyFound = searching && (NOTIFY_WORDS.test(query.trim()) || appNamed);
  const quickFound = searching && (QUICK_WORDS.test(query.trim()) || appNamed);
  const trayFound = searching && (TRAY_WORDS.test(query.trim()) || appNamed);
  const voiceFound = searching && namesSection(VOICE, query);

  // Focus goes back where it was, as soon as it starts closing.
  const giveBack = () => {
    if (!before.current) return;
    const el = before.current as HTMLElement;
    before.current = null;
    // What a pick opened (the chat, for /init) may have taken the focus already; it keeps it.
    const now = document.activeElement;
    if (now && now !== document.body && !now.closest(".settings-dialog")) return;
    if (el.isConnected && !el.closest(".settings-dialog, .palette")) el.focus();
    else focusComposer.value++;
  };
  useEffect(() => {
    if (!focusSetting.peek() || !payload) search.current?.focus();
    return giveBack;
  }, []);
  useEffect(() => { if (leaving) giveBack(); }, [leaving]);

  // Modal: focus that wanders out (a click behind, a chat that grabs it) comes back in.
  useEffect(() => {
    const back = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (gone.current || !box.current || !t || box.current.contains(t) || t.closest(ABOVE)) return;
      search.current?.focus();
    };
    document.addEventListener("focusin", back);
    return () => document.removeEventListener("focusin", back);
  }, []);

  // The palette may send us to one setting: its section opens, then the setting gets the focus.
  const target = focusSetting.value;
  useEffect(() => {
    if (!target || !payload) return;
    focusSetting.value = null;
    const id = sectionOf(sections, target);
    if (!id) return;
    show(id);
    setFocusId(target);
  }, [target, payload]);
  useEffect(() => {
    if (!focusId) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-setting="${focusId}"]`);
    if (!row) return;
    setFocusId(null);
    row.scrollIntoView?.({ block: "center" });
    row.querySelector<HTMLElement>("button, input, select")?.focus();
  }, [focusId, current.id, query]);

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target instanceof Element ? e.target : null;
    if (e.key === "Tab" && box.current) {
      // Tab and Shift+Tab go round inside the dialog.
      const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert]"));
      if (!all.length) return;
      const at = document.activeElement;
      const inside = !!at && box.current.contains(at);
      if (e.shiftKey && (!inside || at === all[0])) { e.preventDefault(); all[all.length - 1].focus(); }
      else if (!e.shiftKey && (!inside || at === all[all.length - 1])) { e.preventDefault(); all[0].focus(); }
    } else if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !t?.closest(OWN_ESCAPE)) {
      e.preventDefault();
      // A search is cleared first; a field's own Escape (undo the edit) has already happened.
      if (t === search.current && query) setQuery("");
      else close();
    }
  };

  // Up and Down walk the sections, as in a list.
  const onNavKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const i = sections.findIndex((x) => x.id === current.id);
    const next = e.key === "Home" ? 0 : e.key === "End" ? sections.length - 1
      : (i + (e.key === "ArrowDown" ? 1 : -1) + sections.length) % sections.length;
    e.preventDefault();
    show(sections[next].id);
    box.current?.querySelector<HTMLElement>(`[data-section="${next}"]`)?.focus();
  };

  const at = sections.findIndex((x) => x.id === current.id);
  return (
    <div class={`settings-layer${leaving ? " is-leaving" : ""}`} inert={leaving || undefined} onAnimationEnd={onAnimationEnd}>
      <div class="settings-scrim" aria-hidden="true" onClick={close} />
      <div ref={box} class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onKeyDown={onKeyDown}>
        <nav class={`settings-nav${searching ? " is-searching" : ""}`} aria-label="Settings sections">
          <h2 id="settings-title" class="settings-title">Settings</h2>
          <label class="settings-search">
            <Icon name="search" size={14} />
            <input
              ref={search} type="text" value={query} placeholder="Search settings" aria-label="Search settings"
              autoComplete="off" spellcheck={false} onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </label>
          <ul class="settings-tabs" style={{ "--at": at }} onKeyDown={onNavKey}>
            {sections.map((x, i) => {
              const on = x.id === current.id && !searching;
              return (
                <li key={x.id}>
                  <button
                    type="button" class={`settings-tab${on ? " is-on" : ""}`} data-section={i}
                    aria-current={on ? "true" : undefined} onClick={() => show(x.id)}
                  >
                    <Icon name={x.icon} size={15} />
                    <span class="settings-tab-text">
                      <span>{x.title}</span>
                      {sectionSummary(x.title) ? <span class="settings-tab-sum">{sectionSummary(x.title)}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!payload ? <p class="settings-none">The agent's settings appear once it is running.</p> : null}
        </nav>
        <div class={`settings-pane${moves ? " is-moved" : ""}`} key={searching ? "search" : `${current.id}:${moves}`}>
          <header class="settings-pane-head">
            <h3 class="settings-pane-title">{searching ? "Search" : current.title}</h3>
            <p class="settings-pane-desc" role={searching ? "status" : undefined}>
              {!searching ? current.description : found.length || notifyFound || quickFound || trayFound ? "Matches from every section." : `No settings match "${query.trim()}".`}
            </p>
          </header>
          <div class="settings-scroll" ref={scroller}>
            {searching && lookFound ? <Appearance /> : null}
            {searching && notifyFound ? <Notifications /> : null}
            {searching && trayFound ? <TraySettings /> : null}
            {searching && quickFound ? <QuickEntrySettings /> : null}
            {searching && voiceFound ? <VoiceNote /> : null}
            {searching
              ? found.map((f) => (
                <section key={f.section.id} class="set-found" aria-label={f.section.title}>
                  <h4 class="set-found-name"><Icon name={f.section.icon} size={14} /><span>{f.section.title}</span></h4>
                  {f.rows.length ? <div class="set-rows">{f.rows.map((s) => <Row key={s.id} s={s} />)}</div> : null}
                  {f.about ? <About /> : null}
                </section>
              ))
              : current.title === OVERVIEW ? <SettingsOverview go={show} />
              : current.title === DESKTOP ? <><Notifications /><TraySettings /><QuickEntrySettings /><Graphics /><Parts rows={current.rows} /><About /><TourAgain /></>
              : current.title === VOICE ? <><VoiceNote /><Parts rows={current.rows} /></>
              : current.title === APPEARANCE ? <><Appearance />{subGroups(current.rows).map((g, _i, all) => (
                <section key={g.name} class="set-sub" aria-label={g.name}>
                  {all.length > 1 || g.name !== MORE ? <h4 class="set-sub-name">{g.name}</h4> : null}
                  <div class="set-rows">{g.rows.map((s) => <Row key={s.id} s={s} />)}</div>
                </section>
              ))}</>
              : subGroups(current.rows).map((g, _i, all) => (
                <section key={g.name} class="set-sub" aria-label={g.name}>
                  {all.length > 1 || g.name !== MORE ? <h4 class="set-sub-name">{g.name}</h4> : null}
                  <div class="set-rows">{g.rows.map((s) => <Row key={s.id} s={s} />)}</div>
                </section>
              ))}
          </div>
        </div>
        <button type="button" class="icon-button settings-close" aria-label="Close settings" title="Close settings (Esc)" onClick={close}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}

/** A section's rows in their titled parts. */
function Parts({ rows }: { rows: SettingView[] }): JSX.Element {
  return (
    <>
      {subGroups(rows).map((g, _i, all) => (
        <section key={g.name} class="set-sub" aria-label={g.name}>
          {all.length > 1 || g.name !== MORE ? <h4 class="set-sub-name">{g.name}</h4> : null}
          <div class="set-rows">{g.rows.map((s) => <Row key={s.id} s={s} />)}</div>
        </section>
      ))}
    </>
  );
}

/** Voice: whether dictation works now, and with what, above the settings for a server of your own. */
function VoiceNote(): JSX.Element {
  const own = voiceOwnServer.value, built = voiceBuiltin.value;
  return (
    <section class="set-sub" aria-label="Dictation">
      <h4 class="set-sub-name">Dictation</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="voice-status">
          <div class="set-text">
            <span class="set-label">{own ? "Your server" : built ? "Ready, on this computer" : "Not set up"}</span>
            <span class="set-hint">
              {own
                ? "Dictation goes to the server below. Leave the address empty to use the speech recognition that comes with the app."
                : built
                  ? "The app brings Whisper and starts it on this computer on the first dictation. Press the mic in the message box, or Ctrl+Shift+D. Nothing leaves this computer."
                  : "Set the address of a Whisper server below to dictate."}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
const APPEARANCE_WORDS = /theme|appearance|dark|light|white|winter|snow|look|colou?r|christmas|holiday|weihnacht|schnee|hell|dunkel|farbe|contrast|kontrast/i;
const THEME_HINT: Record<Theme, string> = {
  dark: "The original: a calm dark room for long sessions",
  light: "Warm paper and dark ink, for bright rooms",
  winter: "A clear winter night with snow that plays with your pointer",
};

/** The app's look: the theme, the snow that comes with Winter, and your own themes. Kept in this window, not in the agent. */
function Appearance(): JSX.Element {
  const t = theme.value;
  const own = activeCustom.value;
  return (
    <section class="set-sub" aria-label="Appearance">
      <h4 class="set-sub-name">Appearance</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="layout">
          <div class="set-text">
            <span class="set-label">Window layout</span>
            <span class="set-hint">
              {layout.value.mode === "free" ? "Free: the sidebar and the preview float where you put them" : `Snap: the sidebar at the ${layout.value.sidebar}, the preview at the ${layout.value.preview}`}
            </span>
          </div>
          <div class="set-control">
            <button type="button" class="button-quiet" onClick={() => { page.value = "chat"; arranging.value = true; }}>Arrange</button>
          </div>
        </div>
        <div class="set-row" data-setting="theme">
          <div class="set-text">
            <span class="set-label" id="set-theme">Theme</span>
            <span class="set-hint">{own ? `Your theme ${own.name}, made from ${THEME_LABEL[own.base]}` : THEME_HINT[t as Theme]}</span>
          </div>
          <div class="set-control">
            <Segments choices={THEMES} cur={t} labelId="set-theme" pick={(c) => setTheme(c as Theme)} labelOf={(c) => THEME_LABEL[c as Theme]} />
          </div>
        </div>
        {t === "winter" ? (
          <div class="set-row" data-setting="snow">
            <div class="set-text">
              <span class="set-label" id="set-snow">Snowfall</span>
              <span class="set-hint">Flakes drift around your pointer and swirl where you click. Off with animations off.</span>
            </div>
            <div class="set-control">
              <button
                type="button" role="switch" aria-checked={snow.value} aria-labelledby="set-snow"
                class={`switch${snow.value ? " is-on" : ""}`} onClick={() => setSnow(!snow.value)}
              >
                <span class="switch-knob" />
              </button>
            </div>
          </div>
        ) : null}
        <YourThemes />
      </div>
    </section>
  );
}

const NOTIFY_WORDS = /notif|alert|background|desktop|benachricht|hinweis|toast/i;

/** System notifications while the window is in the background (state/notify.ts). Kept in this window, not in the agent. */
function Notifications(): JSX.Element {
  const on = notificationsOn.value;
  return (
    <section class="set-sub" aria-label="Notifications">
      <h4 class="set-sub-name">Notifications</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="notifications">
          <div class="set-text">
            <span class="set-label" id="set-notifications">Notifications</span>
            <span class="set-hint">
              While LocalCode is in the background: when a chat is done or waits for your answer. They show the chat's title, never its messages.
            </span>
          </div>
          <div class="set-control">
            <button
              type="button" role="switch" aria-checked={on} aria-labelledby="set-notifications"
              class={`switch${on ? " is-on" : ""}`} onClick={() => setNotifications(!on)}
            >
              <span class="switch-knob" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

const RUNNING_LABEL = { hybrid: "the graphics card moves, the CPU draws", software: "all drawn by the CPU", gpu: "all on the graphics card" } as const;

/** How the window draws: smooth motion on the graphics card, or everything in software. Applies at the next start. */
function Graphics(): JSX.Element | null {
  const d = display.value;
  const [error, setError] = useState<string | null>(null);
  if (!d) return null;
  const restart = needsRestart(d);
  return (
    <section class="set-sub" aria-label="Display">
      <h4 class="set-sub-name">Display</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="gpu">
          <div class="set-text">
            <span class="set-label" id="set-gpu">Smooth animations</span>
            <span class="set-hint">
              The graphics card moves and fades what is on screen; text is still drawn by the CPU. Off saves about 100 MB of memory but can stutter on slower computers.
            </span>
            {d.forced ? <span class="set-hint">LOCALCODE_GPU decides this right now.</span> : null}
            {error ? <span class="set-error" role="alert">{error}</span> : null}
          </div>
          <div class="set-control">
            <button
              type="button" role="switch" aria-checked={d.gpu} aria-labelledby="set-gpu" disabled={d.forced}
              class={`switch${d.gpu ? " is-on" : ""}`} onClick={() => void setGpu(!d.gpu).then(setError)}
            >
              <span class="switch-knob" />
            </button>
          </div>
        </div>
        <div class="set-row">
          <div class="set-text" role="status">
            <span class="set-label">Now</span>
            <span class="set-hint">{restart ? "Takes effect when LocalCode starts again." : `Running with ${RUNNING_LABEL[d.running]}.`}</span>
          </div>
          {restart ? (
            <div class="set-control">
              <button type="button" class="button-quiet" onClick={restartApp}>Restart now</button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** Desktop's part: which app and which agent this is, the app's updates, and the version notice while it stands. */
function About(): JSX.Element {
  const { running, expected } = agentVersions.value;
  const agent = !running ? "Not known yet" : expected && expected !== running ? `${running}, built for ${expected}` : running;
  const notice = versionNotice.value;
  // Read here, the notice has been seen as much as in its banner.
  useEffect(() => { if (notice) markVersionNoticeShown(); }, [notice]);
  return (
    <section class="set-sub about" aria-label="About">
      <h4 class="set-sub-name">About</h4>
      <div class="set-rows">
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
      </div>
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
  const label = LABEL[s.id] ?? sentenceCase(s.label);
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
      {s.id === "permissions" ? <PermissionRules s={s} save={save} /> : null}
      {s.id === "hooks" ? <HooksList /> : null}
      {s.id === "mcp" ? <McpList /> : null}
      {s.id === "memory" ? <MemoryList setError={setError} /> : null}
      {s.id === "url" ? <ConnectionTest /> : null}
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
      if (s.id === "hooks") return <HooksAction setError={setError} />;
      if (s.id === "mcp") return <McpAction fallback={s.value} />;
      if (s.id === "memory") return <MemoryAction fallback={s.value} setError={setError} />;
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
      placeholder={PLACEHOLDER[s.id]}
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

/** The first start's tour, again: Settings closes and the tour comes in its place. And Usage, which
 *  is looked at now and then, from here (as other apps keep it in their settings), the palette or /usage. */
function TourAgain(): JSX.Element {
  return (
    <section class="set-sub" aria-label="Help">
      <h4 class="set-sub-name">Help</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="usage">
          <div class="set-text">
            <span class="set-label">Usage</span>
            <span class="set-hint">Tokens, speed and tools, counted on this computer.</span>
          </div>
          <div class="set-control">
            <button type="button" class="button-quiet" onClick={() => void import("../state/usage").then((u) => u.openUsage())}>Open</button>
          </div>
        </div>
        <div class="set-row" data-setting="tour">
          <div class="set-text">
            <span class="set-label">Tour</span>
            <span class="set-hint">A short look around LocalCode, as on the first start.</span>
          </div>
          <div class="set-control">
            <button type="button" class="button-quiet" onClick={() => { page.value = "chat"; requestTour(); }}>Show again</button>
          </div>
        </div>
      </div>
    </section>
  );
}
