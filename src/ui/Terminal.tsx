import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { keyLabel } from "../keys";
import { activeId, chats } from "../state/app";
import {
  activeTerm, closeTerminal, newTerminal, placeFor, restartTerminal, setTerminalHeight, TERM_DEFAULT_PX, TERM_MIN_PX, maxTermHeight,
  terminalHeight, terminalOpen, terminals, termSelection, type TermInfo,
} from "../state/terminal";
import { focusComposer, insertIntoComposer, showNote } from "../state/ui";
import { Icon } from "./Icon";
import { motionEase, motionMs, motionOff, useLeaving } from "./motion";
import { disposeView, endView, fitView, focusView, mountView, SELECTION_MAX, selectionOf } from "./termView";

// The terminal panel under the chat: tabs on a quiet bar, the shell below, an edge above to make
// it taller or shorter. It is the user's: the agent neither reads nor writes it, and a selection
// goes to the chat only on a click.

const KEY_STEP = 16;
const KEY_STEP_BIG = 64;
/** Let go this far below the shortest height and the panel hides, as Ctrl+J would. */
const HIDE_PX = TERM_MIN_PX - 56;

export const terminalKey = () => keyLabel("J");

/** The panel, while it is open (and on its way out). */
export function TerminalPanel(): JSX.Element | null {
  const open = terminalOpen.value && terminals.value.length > 0;
  const { shown, leaving, onAnimationEnd } = useLeaving(open);
  if (!shown) return null;
  return (
    <section
      class={`term-panel${leaving ? " is-leaving" : ""}`} aria-label="Terminal" style={{ height: `${terminalHeight.value}px` }}
      onAnimationEnd={onAnimationEnd} inert={leaving || undefined}
    >
      <TermEdge />
      <TermBar />
      <TermBody />
    </section>
  );
}

/** Which chat a tab was opened for, as far as its folder says: for the header's button. */
export function tabFor(chatId: string | null): TermInfo | undefined {
  const place = placeFor(chatId);
  const want = (place.cwd ?? "").replace(/\\/g, "/").toLowerCase();
  return terminals.value.find((t) => (place.cwd ? t.cwd.replace(/\\/g, "/").toLowerCase() === want : t.label === place.label) && !t.exited);
}

/**
 * The chat header's terminal button: shows this chat's terminal (a new one in its folder when it
 * has none), or hides the panel when that is what shows.
 */
export function toggleChatTerminal(chatId: string): void {
  const mine = tabFor(chatId);
  if (mine && terminalOpen.value && activeTerm.value === mine.id) {
    terminalOpen.value = false;
    focusComposer.value++;
    return;
  }
  if (mine) {
    activeTerm.value = mine.id;
    terminalOpen.value = true;
    return;
  }
  void newTerminal(chatId);
}

export function TerminalButton({ chatId }: { chatId: string }): JSX.Element {
  const mine = tabFor(chatId);
  const on = !!mine && terminalOpen.value && activeTerm.value === mine.id;
  return (
    <button
      type="button" class={`icon-button term-toggle${on ? " is-on" : ""}`} aria-pressed={on}
      aria-label={on ? "Hide terminal" : "Terminal in this folder"} title={`${on ? "Hide terminal" : "Terminal"} (${terminalKey()})`}
      onClick={() => toggleChatTerminal(chatId)}
    >
      <Icon name="terminal" />
    </button>
  );
}

/** The edge above the panel: drag, arrow keys (Shift for bigger steps), double click for the usual height. */
function TermEdge(): JSX.Element {
  const [dragging, setDragging] = useState(false);
  const [hiding, setHiding] = useState(false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const start = e.clientY;
    const from = terminalHeight.value;
    let wants = from;
    setDragging(true);
    document.documentElement.classList.add("is-resizing-rows");
    const drag = (m: PointerEvent) => {
      wants = from + start - m.clientY;
      setHiding(wants < HIDE_PX);
      setTerminalHeight(wants, false);
    };
    const end = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      document.documentElement.classList.remove("is-resizing-rows");
      setDragging(false);
      setHiding(false);
      if (wants < HIDE_PX) {
        // Hidden by dragging: it comes back at the height it had.
        setTerminalHeight(from);
        terminalOpen.value = false;
      } else setTerminalHeight(wants);
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP;
    if (e.key === "ArrowUp") setTerminalHeight(terminalHeight.value + step);
    else if (e.key === "ArrowDown") setTerminalHeight(terminalHeight.value - step);
    else if (e.key === "Home") setTerminalHeight(TERM_MIN_PX);
    else if (e.key === "End") setTerminalHeight(maxTermHeight(window.innerHeight));
    else return;
    e.preventDefault();
  };

  return (
    <div
      class={`term-edge${dragging ? " is-dragging" : ""}${hiding ? " is-hiding" : ""}`}
      role="separator" aria-orientation="horizontal" tabIndex={0}
      aria-label="Resize terminal" title="Drag to resize, double click for the usual height"
      aria-valuemin={TERM_MIN_PX} aria-valuemax={maxTermHeight(typeof window === "undefined" ? 900 : window.innerHeight)} aria-valuenow={terminalHeight.value}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDblClick={() => setTerminalHeight(TERM_DEFAULT_PX)}
    />
  );
}

const MIDDLE_BUTTON = 1;

/** The tabs, one per shell, with a selection that glides; then New, Send selection and Hide. */
function TermBar(): JSX.Element {
  const list = terminals.value;
  const active = activeTerm.value;
  const strip = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const last = useRef<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const on = strip.current?.querySelector<HTMLElement>(".term-tab.is-on");
    const t = thumb.current;
    if (!t) return;
    t.hidden = !on;
    if (!on) { last.current = null; return; }
    const x = on.offsetLeft, w = on.offsetWidth;
    t.style.width = `${w}px`;
    t.style.transform = `translateX(${x}px)`;
    const was = last.current;
    last.current = { x, w };
    if (!was || (was.x === x && was.w === w) || motionOff() || typeof t.animate !== "function") return;
    t.animate(
      [{ transform: `translateX(${was.x}px) scaleX(${was.w / w})` }, { transform: `translateX(${x}px)` }],
      { duration: motionMs("--dur-2"), easing: motionEase("--spring-soft") },
    );
  }, [active, list]);

  const send = () => {
    const id = activeId.value;
    if (active === null || !id) return;
    const { text, cut } = selectionOf(active);
    if (!text.trim()) return;
    insertIntoComposer(id, "```\n" + text.replace(/\s+$/, "") + "\n```");
    if (cut) showNote(`Only the first ${SELECTION_MAX.toLocaleString("en")} characters went to the chat`, 4000);
  };
  const close = (t: TermInfo) => {
    disposeView(t.id);
    void closeTerminal(t.id);
  };
  const hide = () => {
    terminalOpen.value = false;
    focusComposer.value++;
  };
  // A chat to send to, and one that is not the other agent's own terminal.
  const canSend = termSelection.value && !!activeId.value && chats.value.some((c) => c.id === activeId.value);

  return (
    <div class="term-bar">
      <div class="term-tabs" role="tablist" aria-label="Terminals" ref={strip}>
        <span class="term-thumb" ref={thumb} aria-hidden="true" />
        {list.map((t, i) => {
          const on = t.id === active;
          const label = tabLabel(list, i);
          const state = !t.exited ? "is-live" : t.code ? "is-failed" : "is-ended";
          return (
            <div key={t.id} class={`term-tab ${state}${on ? " is-on" : ""}`}>
              <button
                type="button" role="tab" id={`term-tab-${t.id}`} aria-selected={on} aria-controls="term-body" tabIndex={on ? 0 : -1}
                class="term-tab-pick" title={`${t.cwd} (${t.shell})${t.exited ? `, ended${t.code ? ` with code ${t.code}` : ""}` : ""}`}
                onClick={() => { activeTerm.value = t.id; focusView(t.id); }}
                onAuxClick={(e) => { if (e.button === MIDDLE_BUTTON) close(t); }}
                onKeyDown={(e) => tabKeys(e, list, t.id)}
              >
                <span class="term-knot" aria-hidden="true" />
                <span class="term-label">{label}</span>
              </button>
              <button type="button" class="icon-button term-tab-close" aria-label={`Close terminal: ${label}`} title="Close terminal" onClick={() => close(t)}>
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" class="icon-button term-new" aria-label="New terminal" title="New terminal in this chat's folder" onClick={() => void newTerminal()}>
        <Icon name="plus" />
      </button>
      <span class="term-bar-gap" />
      {canSend ? (
        <button type="button" class="quiet-button term-send" title="Put the selected text into the message you are writing" onClick={send}>
          Send selection to chat
        </button>
      ) : null}
      <button type="button" class="icon-button" aria-label="Hide terminal" title={`Hide terminal (${terminalKey()})`} onClick={hide}>
        <Icon name="chevron-down" />
      </button>
    </div>
  );
}

/** A tab's words; a second terminal in the same folder is "api 2", a third "api 3". */
export function tabLabel(list: TermInfo[], at: number): string {
  const label = list[at].label;
  const before = list.slice(0, at).filter((t) => t.label === label).length;
  return before ? `${label} ${before + 1}` : label;
}

/** Left and right walk the tabs, Delete closes one (the tablist's own keys). */
function tabKeys(e: KeyboardEvent, list: TermInfo[], id: number): void {
  const at = list.findIndex((t) => t.id === id);
  let next: TermInfo | undefined;
  if (e.key === "ArrowRight") next = list[(at + 1) % list.length];
  else if (e.key === "ArrowLeft") next = list[(at - 1 + list.length) % list.length];
  else if (e.key === "Home") next = list[0];
  else if (e.key === "End") next = list[list.length - 1];
  else if (e.key === "Delete") { disposeView(id); void closeTerminal(id); e.preventDefault(); return; }
  else return;
  e.preventDefault();
  activeTerm.value = next.id;
  document.getElementById(`term-tab-${next.id}`)?.focus();
}

/** The shell of the tab on screen, and a quiet line when it has ended. */
function TermBody(): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const id = activeTerm.value;
  const tab = terminals.value.find((t) => t.id === id);
  // The first show of a panel, or a new tab, takes the keys at once.
  const shownBefore = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el || id === null) return;
    void mountView(id, el, true);
    shownBefore.current = true;
  }, [id]);
  // An ended shell shows no cursor.
  const ended = !!tab?.exited;
  useEffect(() => { if (ended && id !== null) endView(id); }, [ended, id]);
  // The shell follows the panel's size (dragging the edge, the window, the sidebar).
  useEffect(() => {
    const el = box.current;
    if (!el || id === null || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fitView(id));
    ro.observe(el);
    return () => ro.disconnect();
  }, [id]);
  return (
    <div class="term-body" id="term-body" role="tabpanel" aria-labelledby={id !== null ? `term-tab-${id}` : undefined}>
      <div class="term-screen" ref={box} />
      {tab?.exited ? (
        <div class="term-ended" role="status">
          <span class={`term-knot${tab.code ? " is-failed" : ""}`} aria-hidden="true" />
          <span class="term-ended-text">{tab.code ? `The shell ended with code ${tab.code}` : "The shell ended"}</span>
          <button type="button" class="text-button" onClick={() => { disposeView(tab.id); void restartTerminal(tab.id); }}>Start again</button>
          <button type="button" class="text-button" onClick={() => { disposeView(tab.id); void closeTerminal(tab.id); }}>Close</button>
        </div>
      ) : null}
    </div>
  );
}
