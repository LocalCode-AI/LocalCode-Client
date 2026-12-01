import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { LogoMark } from "../../src/ui/Icon";
import { motionMs, motionOff, Roll } from "../../src/ui/motion";
import { Snow } from "../../src/ui/Snow";
import type { Backend } from "./backend";
import {
  applyPhase, displayPath, DONE_GREETING, doneLine, failedPhase, freshProgress, installTitle, modeFor,
  PHASE_LABEL, PHASES, primaryLabel, stepDetail, welcomeText,
  type Info, type Phase, type PhaseEvent, type Progress, type Words,
} from "./flow";

// The setup's window: the top row with the brand and the window's own controls, the ghost word
// behind everything, and one view at a time (welcome, options, waiting on the open app, the
// install on its thread, done). A view that is left slides away; the next one comes from the other
// side, part after part, like a chat switch in the app.

type View = "welcome" | "options" | "waiting" | "installing" | "done";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A duration token, or none with motion off. */
const beat = (name: string) => (motionOff() ? 0 : motionMs(name));
const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : "Something went wrong.");

/** `intro`: the window opened under the intro, so the welcome waits for its line to clear. */
export function Setup({ backend, info, intro = false }: { backend: Backend; info: Info; intro?: boolean }): JSX.Element {
  const mode = modeFor(info.version, info.existing);
  const demo = info.demo !== null;
  const [view, setView] = useState<View>("welcome");
  const [back, setBack] = useState(false);
  const [switched, setSwitched] = useState(false);
  const [dir, setDir] = useState(info.existing?.dir ?? info.defaultDir);
  const [dirError, setDirError] = useState<string | null>(null);
  const [desktop, setDesktop] = useState(true);
  const [autostart, setAutostart] = useState(true);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress>(freshProgress);
  const [busy, setBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const label = primaryLabel(mode, info.version);
  const shownDir = displayPath(dir, info.home);

  /** To `next`: the old view lifts away (a copy of it), the new one comes in from the other side. */
  const go = (next: View, backwards = false) => {
    const el = document.querySelector<HTMLElement>(".view");
    if (el && !motionOff()) {
      const r = el.getBoundingClientRect();
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.classList.add("view-out");
      ghost.classList.toggle("is-back", backwards);
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      document.body.append(ghost);
      const drop = () => ghost.remove();
      ghost.addEventListener("animationend", (e) => { if (e.target === ghost) drop(); });
      setTimeout(drop, motionMs("--dur-switch-out") + 400);
    }
    setBack(backwards);
    setSwitched(true);
    setView(next);
  };

  const begin = async () => {
    setOpenError(null);
    if (await backend.appRunning(dir).catch(() => false)) {
      setCloseError(null);
      go("waiting");
      return;
    }
    void runInstall(view !== "installing");
  };

  const closeApp = async () => {
    setClosing(true);
    setCloseError(null);
    try {
      await backend.closeApp(dir);
      setClosing(false);
      void runInstall(true);
    } catch (e) {
      setClosing(false);
      setCloseError(message(e));
    }
  };

  const runInstall = async (switchView: boolean) => {
    setProgress(freshProgress());
    setBusy(true);
    if (switchView) {
      go("installing");
      // The view settles before its first knot moves.
      await wait(beat("--dur-3"));
    }
    let last: Phase = "prepare";
    try {
      await backend.install({ mode, dir, desktopShortcut: desktop }, (e: PhaseEvent) => {
        last = e.phase;
        setProgress((p) => applyPhase(p, e));
      });
    } catch (e) {
      setBusy(false);
      // The install reports its own failure; a broken call fails where it stood.
      setProgress((p) => (failedPhase(p) ? p : applyPhase(p, { phase: last, state: "failed", detail: message(e) })));
      return;
    }
    setBusy(false);
    // The last check draws and the thread rests a moment before the view moves on.
    await wait(beat("--dur-5"));
    go("done");
    if (autostart) {
      await wait(motionOff() ? 600 : motionMs("--dur-5") * 2);
      await openApp();
    }
  };

  const openApp = async () => {
    try {
      await backend.launch(dir);
    } catch (e) {
      setOpenError(message(e));
      return;
    }
    await farewell();
  };

  /** The window's content leaves calmly, then the setup ends. */
  const farewell = async () => {
    setLeaving(true);
    await wait(beat("--dur-out-3") + beat("--dur-1"));
    await backend.quit();
  };

  const change = async () => {
    setDirError(null);
    try {
      const picked = await backend.chooseDir(dir);
      if (picked) setDir(picked);
    } catch (e) {
      setDirError(message(e));
    }
  };

  // Enter does what the view's main button says (unless a control has the focus); Esc goes back
  // where there is a back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      if (e.key === "Enter" && !(e.target as Element | null)?.closest?.("button, input, a")) {
        const main = document.querySelector<HTMLButtonElement>(".view [data-main]");
        if (main && !main.disabled) {
          e.preventDefault();
          main.click();
        }
      } else if (e.key === "Escape" && (view === "options" || (view === "waiting" && !closing))) {
        go("welcome", true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const viewClass = `view view-${view}${switched ? " is-switched" : intro ? " is-first after-intro" : " is-first"}${back ? " is-back" : ""}`;
  const ctx = { mode, dir: shownDir, desktop, version: info.version };
  const failed = failedPhase(progress);

  return (
    <div class={`setup${leaving ? " is-leaving" : ""}`} data-view={view}>
      <TopRow demo={demo} busy={busy} backend={backend} />
      <main class="setup-body">
        <Ghost word="LocalCode" />
        {view === "welcome" && (() => {
          const t = welcomeText(mode, info.version, info.existing);
          return (
            <section key="welcome" class={viewClass} aria-labelledby="setup-title">
              <Greeting id="setup-title" words={t.greeting} />
              <p class="view-line" style={{ "--i": 2 }}>{t.line}</p>
              <div class="view-actions" style={{ "--i": 3 }}>
                <button type="button" class="button-primary" data-main onClick={() => void begin()}><Roll>{label}</Roll></button>
                <button type="button" class="button-quiet" onClick={() => go("options")}>Options</button>
              </div>
            </section>
          );
        })()}
        {view === "options" && (
          <section key="options" class={viewClass} aria-labelledby="setup-title">
            <h1 id="setup-title" class="view-title" style={{ "--i": 0 }}>Options</h1>
            <div class="opts">
              <div class="opt" style={{ "--i": 1 }}>
                <div class="opt-text">
                  <span class="opt-label" id="opt-dir">Location</span>
                  <span class="opt-path" title={dir}>{shownDir}</span>
                  <span class="opt-hint">{mode === "install" ? "For your Windows account only." : "LocalCode is installed here."}</span>
                  {dirError ? <span class="opt-error" role="alert">{dirError}</span> : null}
                </div>
                {mode === "install" && !demo ? <button type="button" class="text-button" aria-describedby="opt-dir" onClick={() => void change()}>Change</button> : null}
              </div>
              {mode !== "update" ? (
                <div class="opt" style={{ "--i": 2 }}>
                  <span class="opt-label" id="opt-desktop">Desktop shortcut</span>
                  <Switch on={desktop} labelledBy="opt-desktop" set={setDesktop} />
                </div>
              ) : null}
              <div class="opt" style={{ "--i": mode !== "update" ? 3 : 2 }}>
                <span class="opt-label" id="opt-start">Start LocalCode when done</span>
                <Switch on={autostart} labelledBy="opt-start" set={setAutostart} />
              </div>
            </div>
            <div class="view-actions" style={{ "--i": 4 }}>
              <button type="button" class="button-primary" data-main onClick={() => void begin()}><Roll>{label}</Roll></button>
              <button type="button" class="button-quiet" onClick={() => go("welcome", true)}>Back</button>
            </div>
          </section>
        )}
        {view === "waiting" && (
          <section key="waiting" class={viewClass} aria-labelledby="wait-title">
            <div class={`wait-card${closing ? " is-closing" : ""}`} style={{ "--i": 0 }} role="alertdialog" aria-labelledby="wait-title" aria-describedby="wait-text">
              <svg class="wait-edge" aria-hidden="true" focusable="false"><rect width="100%" height="100%" rx={15} pathLength={1} /></svg>
              <p class="wait-title" id="wait-title"><span class="wait-knot" aria-hidden="true" />LocalCode is open</p>
              <p class="wait-text" id="wait-text">Setup closes it first, so its files can be replaced. An answer that is still running stops.</p>
              {closeError ? <p class="wait-error" role="alert">{closeError}</p> : null}
              <div class="wait-actions">
                <button type="button" class="button-primary" data-main disabled={closing} onClick={() => void closeApp()}>
                  {closing ? "Closing LocalCode…" : <Roll>{closeError ? "Try again" : "Close LocalCode"}</Roll>}
                </button>
                <button type="button" class="button-quiet" disabled={closing} onClick={() => go("welcome", true)}>Back</button>
              </div>
            </div>
          </section>
        )}
        {view === "installing" && (
          <section key="installing" class={viewClass} aria-labelledby="setup-title">
            <Greeting id="setup-title" words={installTitle(mode)} small />
            <ol class="steps" style={{ "--i": 2 }} aria-label="Install steps">
              {PHASES.map((ph) => (
                <Step key={ph} phase={ph} state={progress.steps[ph]} detail={stepDetail(ph, progress.steps[ph], ctx, progress.notes[ph])} />
              ))}
            </ol>
            {failed ? (
              <div class="view-actions is-late" role="alert">
                <button type="button" class="button-primary" data-main onClick={() => void begin()}><Roll>Try again</Roll></button>
                <button type="button" class="button-quiet" onClick={() => void backend.quit()}>Close</button>
              </div>
            ) : null}
          </section>
        )}
        {view === "done" && (
          <section key="done" class={viewClass} aria-labelledby="setup-title">
            <Greeting id="setup-title" words={DONE_GREETING} />
            <p class="view-line" style={{ "--i": 2 }}>{doneLine(mode, info.version, autostart && !openError, demo)}</p>
            {openError ? <p class="view-error" style={{ "--i": 2.5 }} role="alert">{openError}</p> : null}
            {!autostart || openError ? (
              <div class="view-actions" style={{ "--i": 3 }}>
                <button type="button" class="button-primary" data-main onClick={() => void openApp()}><Roll>Open LocalCode</Roll></button>
                <button type="button" class="button-quiet" onClick={() => void backend.quit()}>Close</button>
              </div>
            ) : null}
          </section>
        )}
      </main>
      <footer class="setup-foot micro">
        <span>LocalCode {info.version}</span>
        <span>{welcomeText(mode, info.version, info.existing).foot}</span>
      </footer>
      <Snow />
    </div>
  );
}

function TopRow({ demo, busy, backend }: { demo: boolean; busy: boolean; backend: Backend }): JSX.Element {
  return (
    <header class="setup-top" data-tauri-drag-region>
      <span class="brand" data-tauri-drag-region="deep"><LogoMark size={18} /><span>LocalCode</span></span>
      {demo ? <span class="setup-tag" title="Nothing is installed, closed or written">preview</span> : null}
      <div class="win-controls">
        <button type="button" class="win-button" aria-label="Minimize" title="Minimize" onClick={() => void backend.minimize()}>
          <svg width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true" focusable="false"><path d="M0 5h10" /></svg>
        </button>
        <button
          type="button" class="win-button win-close" aria-label="Close"
          title={busy ? "LocalCode is being installed. Close the setup when it is done." : "Close"}
          disabled={busy} onClick={() => void backend.quit()}
        >
          <svg width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true" focusable="false"><path d="M.75.75l8.5 8.5M9.25.75l-8.5 8.5" /></svg>
        </button>
      </div>
    </header>
  );
}

/** A display-serif headline, word by word; one word italic and quieter. */
function Greeting({ id, words, small }: { id: string; words: Words; small?: boolean }): JSX.Element {
  return (
    <h1 id={id} class={`greeting${small ? " is-small" : ""}`} style={{ "--i": 0 }}>
      {words.words.map((w, i) => {
        const word = i === words.em ? <em class="gw" style={{ "--w": i }}>{w}</em> : <span class="gw" style={{ "--w": i }}>{w}</span>;
        return i ? [" ", word] : word;
      })}
    </h1>
  );
}

function Switch({ on, set, labelledBy }: { on: boolean; set: (v: boolean) => void; labelledBy: string }): JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={on} aria-labelledby={labelledBy} class={`switch${on ? " is-on" : ""}`} onClick={() => set(!on)}>
      <span class="switch-knob" />
    </button>
  );
}

/** One phase on the thread: its knot (hollow, breathing blue, a green check, or red) and its words. */
function Step({ phase, state, detail }: { phase: Phase; state: string; detail: string }): JSX.Element {
  return (
    <li class={`st is-${state}`}>
      <span class="st-reach" aria-hidden="true" />
      <span class="st-node" aria-hidden="true">
        <span class="st-box" />
        <svg class="st-check" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" focusable="false">
          <path d="M3.5 8.5 6.5 11.5 12.5 4.75" pathLength={1} />
        </svg>
      </span>
      <span class="st-text">
        <span class="st-label">{PHASE_LABEL[phase]}</span>
        <span class="st-detail" key={`${state}:${detail}`}>{detail}</span>
        <span class="sr-only">{state === "pending" ? ", waiting" : state === "running" ? ", running" : state === "done" ? ", done" : ", failed"}</span>
      </span>
    </li>
  );
}

const GHOST_FONT = '400 100px "Instrument Serif"';
const GHOST_TRACKING = -0.03;
const GHOST_EM_PER_LETTER = 0.36;

/** The name set edge to edge behind the views, a few percent of the foreground (as in the app). */
function Ghost({ word }: { word: string }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let gone = false;
    const fonts = document.fonts;
    if (!fonts?.load) return;
    void fonts.load(GHOST_FONT, word).then(() => {
      const g = document.createElement("canvas").getContext("2d");
      if (gone || !g || !ref.current) return;
      g.font = GHOST_FONT;
      const w = g.measureText(word).width + GHOST_TRACKING * 100 * [...word].length;
      if (w > 0) ref.current.style.setProperty("--fit", (w / 100).toFixed(3));
    }, () => { /* the default width stands */ });
    return () => { gone = true; };
  }, [word]);
  const guess = ([...word].length * GHOST_EM_PER_LETTER).toFixed(3);
  return <div class="ghost" aria-hidden="true"><span ref={ref} class="ghost-word" style={{ "--fit": guess }}>{word}</span></div>;
}
