import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { version as appVersion } from "../../package.json";
import {
  amountText, appUpdate, closeUpdateDialog, formatNotes, restartNow, splitNotes, startUpdate, STEPS, threadState,
  updateDialog, type AppUpdate, type Phase, type Step,
} from "../state/update";
import { focusComposer } from "../state/ui";
import { Icon } from "./Icon";
import { introShowing } from "./Intro";
import { Markdown } from "./Markdown";
import { Collapse, CountUp, motionMs, motionOff, Roll, useLeaving } from "./motion";

// The app's update as a moment of its own: the announcement with the notes, the download on a
// thread with a knot per step, and the restart. The banner stays as the quiet way back here.

// What Tab may land on inside a dialog.
const FOCUSABLE = "button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])";
// What may hold the focus while it is open: the window's own buttons.
const ABOVE = ".win-controls";
/** The notes the announcement shows before "Show all". */
const SHORT_NOTES = 5;
const STEP_LABEL: Record<Step, string> = { download: "Download", verify: "Verify", ready: "Ready" };

/**
 * A dialog over the app in the update's own layer: the scrim, the ink card, the focus kept inside
 * and given back, Escape and a click on the scrim to close. `leaving` while it plays its way out.
 */
export function UpdateLayer({ label, leaving, onClose, onAnimationEnd, children, class: cls }: {
  label: string; leaving: boolean; onClose: () => void; onAnimationEnd: (e: AnimationEvent) => void; children: ComponentChildren; class?: string;
}): JSX.Element {
  const card = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(document.activeElement);
  const gone = useRef(leaving);
  gone.current = leaving;

  const giveBack = () => {
    const el = before.current as HTMLElement | null;
    before.current = null;
    const now = document.activeElement;
    if (now && now !== document.body && !card.current?.contains(now)) return;
    if (el?.isConnected && !el.closest(".update-layer")) el.focus();
    else focusComposer.value++;
  };
  useEffect(() => {
    // The card itself takes the focus, not a button: a key held from typing presses nothing.
    card.current?.focus();
    return giveBack;
  }, []);
  useEffect(() => { if (leaving) giveBack(); }, [leaving]);
  useEffect(() => {
    const back = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (gone.current || !card.current || !t || card.current.contains(t) || t.closest(ABOVE)) return;
      card.current.focus();
    };
    document.addEventListener("focusin", back);
    return () => document.removeEventListener("focusin", back);
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab" && card.current) {
      const all = [...card.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert]"));
      if (!all.length) { e.preventDefault(); return; }
      const at = document.activeElement;
      const inside = !!at && at !== card.current && card.current.contains(at);
      if (e.shiftKey && (!inside || at === all[0])) { e.preventDefault(); all[all.length - 1].focus(); }
      else if (!e.shiftKey && (!inside || at === all[all.length - 1])) { e.preventDefault(); all[0].focus(); }
    } else if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div class={`update-layer${leaving ? " is-leaving" : ""}${cls ? ` ${cls}` : ""}`} inert={leaving || undefined} onAnimationEnd={onAnimationEnd}>
      <div class="update-scrim" onClick={onClose} />
      <div ref={card} class="update-card" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
        <button type="button" class="icon-button update-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="x" />
        </button>
        {children}
      </div>
    </div>
  );
}

/**
 * False until the intro is over and the app's own entrance has settled for `pause` (a duration
 * token), so nothing comes in on top of it; then true for good. At once with motion off.
 */
export function useAfterIntro(pause: string): boolean {
  const [settled, setSettled] = useState(() => !introShowing.peek() && motionOff());
  const intro = introShowing.value;
  useEffect(() => {
    if (settled || intro) return;
    if (motionOff()) { setSettled(true); return; }
    const t = setTimeout(() => setSettled(true), motionMs(pause));
    return () => clearTimeout(t);
  }, [settled, intro]);
  return settled && !intro;
}

/** The announcement, while it is asked for and nothing else holds the window (the intro). */
export function UpdateDialogHost(): JSX.Element | null {
  const update = appUpdate.value;
  const free = useAfterIntro("--dur-5");
  const open = updateDialog.value && free && update ? update : null;
  const { shown, leaving, onAnimationEnd } = useLeaving(open);
  // An update that went away (Later in the banner) closes the dialog with it.
  useEffect(() => { if (!update) closeUpdateDialog(); }, [update]);
  if (!shown) return null;
  return <UpdateDialog update={open ?? shown} leaving={leaving} onAnimationEnd={onAnimationEnd} />;
}

export function UpdateDialog({ update, leaving = false, onAnimationEnd = () => {} }: {
  update: AppUpdate; leaving?: boolean; onAnimationEnd?: (e: AnimationEvent) => void;
}): JSX.Element {
  const { phase } = update;
  const notes = formatNotes(update.notes);
  const { head, rest, hidden } = splitNotes(notes, SHORT_NOTES);
  const [all, setAll] = useState(false);
  const started = phase.kind !== "available";
  const close = closeUpdateDialog;

  return (
    <UpdateLayer label={`LocalCode ${update.version}`} leaving={leaving} onClose={close} onAnimationEnd={onAnimationEnd}>
      <div class="update-body">
        <p class="update-kicker update-in micro" style={{ "--i": 0 }}>
          <span class="update-kicker-knot" aria-hidden="true" />Update
        </p>
        <h2 class="update-title">
          <span class="uw" style={{ "--i": 0.5 }}>LocalCode</span>{" "}
          <span class="uw" style={{ "--i": 1 }}>{update.version}</span>{" "}
          <span class="uw" style={{ "--i": 1.5 }}>is</span>{" "}
          <em class="uw" style={{ "--i": 2 }}>ready</em>
        </h2>
        <p class="update-line update-in" style={{ "--i": 2.5 }}>
          {`You have ${appVersion}. Your chats and settings stay as they are.`}
        </p>
        {notes ? (
          <section class="update-notes update-in" style={{ "--i": 3.5 }} aria-label={`What's new in ${update.version}`}>
            {/* Grouped notes carry their own labels (New, Fixed); plain ones get this one. */}
            {notes.startsWith("### ") ? null : <h3 class="update-label micro">What's new</h3>}
            <Markdown text={head} />
            {rest ? (
              <>
                <Collapse open={all} fade id="update-more">
                  <div class="update-more"><Markdown text={rest} /></div>
                </Collapse>
                {all ? null : (
                  <button type="button" class="text-button update-all" aria-expanded={false} aria-controls="update-more" onClick={() => setAll(true)}>
                    {`Show all ${hidden + SHORT_NOTES}`}
                  </button>
                )}
              </>
            ) : null}
          </section>
        ) : null}
      </div>
      <Collapse open={started} fade>
        <Progress phase={phase} />
      </Collapse>
      <div class="update-actions update-in" style={{ "--i": 4.5 }}>
        <Actions phase={phase} onHide={close} />
      </div>
    </UpdateLayer>
  );
}

/** The buttons for where the update is. */
function Actions({ phase, onHide }: { phase: Phase; onHide: () => void }): JSX.Element | null {
  switch (phase.kind) {
    case "available":
      return (
        <>
          <button type="button" class="button-quiet" onClick={onHide}>Later</button>
          <button type="button" class="button-primary" onClick={() => void startUpdate()}><Roll>Update now</Roll></button>
        </>
      );
    case "downloading":
    case "installing":
      // It goes on in the banner.
      return <button type="button" class="button-quiet" onClick={onHide}>Hide</button>;
    case "ready":
      return (
        <>
          <button type="button" class="button-quiet" onClick={onHide}>Later</button>
          <button type="button" class="button-primary" onClick={() => void restartNow()}><Roll>Restart to update</Roll></button>
        </>
      );
    case "failed":
      return (
        <>
          <button type="button" class="button-quiet" onClick={onHide}>Later</button>
          <button type="button" class="button-primary" onClick={() => void startUpdate()}><Roll>Try again</Roll></button>
        </>
      );
    case "restarting":
      return null;
  }
}

/** The download on a thread: a knot per step, the line growing with the bytes, the count beside it. */
export function Progress({ phase }: { phase: Phase }): JSX.Element {
  const t = threadState(phase);
  // Steps that get done while the dialog is open draw their check; ones done before just show it.
  const [doneAtOpen] = useState(t.done);
  const share = phase.kind === "downloading" && phase.total ? Math.min(1, phase.downloaded / phase.total) : null;
  return (
    <div class="update-progress">
      <div
        class="update-thread" style={{ "--grown": t.grown }} role="progressbar" aria-label="Update"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(t.grown * 100)}
        aria-valuetext={statusText(phase)}
      >
        <span class="update-track" />
        <span class="update-fill" />
        {STEPS.map((step, i) => {
          const state = t.failed === step ? "is-failed" : i < t.done ? "is-done" : t.current === step ? "is-running" : "is-waiting";
          return (
            <span key={step} class={`update-node ${state}${i >= doneAtOpen ? " is-moved" : ""}`} style={{ "--at": i / 2 }} aria-hidden="true">
              <span class="update-box" />
              <svg class="update-check" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" focusable="false">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.75" pathLength={1} />
              </svg>
            </span>
          );
        })}
      </div>
      <ol class="update-steps micro" aria-hidden="true">
        {STEPS.map((step, i) => (
          <li
            key={step} style={{ "--at": i / 2 }}
            class={t.failed === step ? "is-failed" : t.current === step ? "is-current" : i < t.done ? "is-done" : undefined}
          >{STEP_LABEL[step]}</li>
        ))}
      </ol>
      <p class={`update-status${phase.kind === "failed" ? " is-error" : ""}`} role={phase.kind === "failed" ? "alert" : undefined}>
        {phase.kind === "downloading" && share !== null && share < 1
          ? <CountUp value={phase.downloaded} format={(n) => amountText(n, phase.total)} />
          : statusText(phase)}
      </p>
    </div>
  );
}

/** The line under the thread. */
export function statusText(phase: Phase): string {
  switch (phase.kind) {
    case "available": return "";
    case "downloading":
      if (phase.total && phase.downloaded >= phase.total) return "Checking the signature";
      return phase.downloaded ? amountText(phase.downloaded, phase.total) : "Starting the download";
    case "installing": return "Putting the new version in place";
    case "ready": return phase.installed ? "Installed. Restart LocalCode to use it." : "Verified and ready. LocalCode restarts to install it.";
    case "restarting": return "Restarting";
    case "failed": return phase.message;
  }
}
