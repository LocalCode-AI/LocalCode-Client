import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PermissionOption } from "../acp/types";
import { activeId, answerPermission, chats, chatState } from "../state/app";
import type { Item } from "../state/chat";
import { Diff } from "./Diff";
import { HunkDiff } from "./HunkDiff";
import { Roll } from "./motion";
import { useShownChat } from "./shownChat";

type ToolItem = Extract<Item, { type: "tool" }>;

// The card's outer corner radius (--radius-float plus its 1 px border), for the SVG edge's rect.
const EDGE_RADIUS = 15;

const LABEL: Record<PermissionOption["kind"], string> = {
  allow_once: "Allow",
  allow_always: "Always allow in this folder",
  reject_once: "Deny",
  reject_always: "Always deny",
};

// Enter right after the card appears was meant for something else (sending, a list).
const ARM_MS = 400;

// Lists, menus and dialogs (the palette, an agent's panel) own their Enter and Escape (pick, send,
// close), so a key there never answers.
const OWN_KEYS = "[role=listbox], [role=menu], [role=dialog], .picker, .row-menu";

/** Whether Enter or Escape on the page should answer the open permission question. */
export function permissionKeyApplies(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest(OWN_KEYS)) return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return true;
  if (el.closest(OWN_KEYS)) return false;
  // Text in the composer means Enter and Escape are part of typing.
  if (el instanceof HTMLTextAreaElement) return el.value.trim() === "";
  // A focused button or field answers Enter itself.
  return !el.matches("input, select, button, a, [role=option], [contenteditable=true]");
}

/**
 * Whether the card may take the focus when it appears: from the page, the empty composer or the
 * transcript (a tool row just clicked). Never from an open picker, menu, the palette or another page.
 */
export function mayTakeFocus(el: Element | null): boolean {
  if (!el || el === document.body) return true;
  if (el.closest(OWN_KEYS)) return false;
  if (el instanceof HTMLTextAreaElement && el.closest(".composer")) return el.value.trim() === "";
  return Boolean(el.closest(".column:not(.settings)"));
}

/** The one framed element: the agent waits for a yes or no on this step. */
export function Permission({ item }: { item: ToolItem }): JSX.Element | null {
  // Its own chat's question: beside other chats that need not be the open one.
  const id = useShownChat();
  const pending = id ? chatState(id).value.permission : undefined;
  const question = pending?.toolCallId === item.id ? pending : undefined;
  const live = question?.options ?? [];
  const card = useRef<HTMLDivElement>(null);
  const allowButton = useRef<HTMLButtonElement>(null);
  const dangerous = Boolean(item.dangerous);
  // Once answered the card folds away; it keeps its buttons for that, but they answer nothing.
  const kept = useRef(live);
  if (live.length) kept.current = live;
  const options = kept.current;
  // Another agent's options mean what it says they mean ("Always Allow" is not per folder there).
  const ownWords = Boolean(id && chats.value.find((c) => c.id === id)?.agent);
  // LocalCode's "Always allow npm test" names its command, next to "Always allow in this folder".
  const label = (o: PermissionOption) => (ownWords || o.optionId === "rule" ? o.name : LABEL[o.kind] ?? o.name);
  const shownAllow = options.find((o) => o.kind === "allow_once");
  const shownDeny = options.find((o) => o.kind === "reject_once") ?? options.find((o) => o.kind === "reject_always");
  const allow = live.length ? shownAllow : undefined;
  const deny = live.length ? shownDeny : undefined;

  // A change in several hunks: the hunks left out (by index). Allowing then writes only the others;
  // with every hunk left out nothing can be allowed, only denied.
  const hunks = item.hunks;
  const [left, setLeft] = useState<number[]>([]);
  useEffect(() => setLeft([]), [question?.toolCallId]);
  const leftRef = useRef(left);
  leftRef.current = left;
  const partial = Boolean(hunks && left.length);
  const noneTaken = Boolean(hunks && left.length === hunks.length);
  const isAllow = (o: PermissionOption) => o.kind === "allow_once" || o.kind === "allow_always";
  const answer = (o: PermissionOption) => {
    const out = leftRef.current;
    if (hunks && isAllow(o) && out.length === hunks.length) return;
    answerPermission(o.optionId, hunks && isAllow(o) && out.length ? [...out].sort((a, b) => a - b) : undefined);
  };
  const toggle = (i: number) => setLeft((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]));

  // The caret goes to Allow, so Enter is that button's own press; a dangerous step's card takes it
  // instead, so only a click or a deliberate move to Allow answers (see mayTakeFocus for when).
  useEffect(() => {
    // A question in a chat beside the open one waits for a click; it never pulls the focus away.
    if (!question || id !== activeId.peek() || !mayTakeFocus(document.activeElement)) return;
    (dangerous ? card.current : allowButton.current)?.focus({ preventScroll: true });
  }, [question]);

  useEffect(() => {
    if (!question) return;
    const shownAt = Date.now();
    // A button presses on Space's keyup, so a Space held back on keydown is held back there too.
    let spaceHeld = false;
    const early = (e: KeyboardEvent) => e.repeat || Date.now() - shownAt < ARM_MS;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const inCard = Boolean(card.current?.contains(document.activeElement));
      // Keys from the page answer the open chat's question, not one in a chat beside it.
      if (!inCard && id !== activeId.peek()) return;
      if (e.key === " ") {
        // Space only ever presses a focused card button (Allow on a dangerous card only once the
        // user moved there, since the card never puts the focus on it); not held, not early.
        spaceHeld = inCard && early(e);
        if (spaceHeld) e.preventDefault();
      } else if (e.key === "Enter" && !e.shiftKey) {
        // A held key, or one pressed before the card could be read, must not press a card button either.
        if (early(e)) {
          if (inCard) e.preventDefault();
          return;
        }
        // A focused card button presses itself; a dangerous step takes no Enter from the page.
        if (inCard || dangerous || !allow || !permissionKeyApplies(e)) return;
        e.preventDefault();
        answer(allow);
      } else if (e.key === "Escape" && deny && !e.repeat && (inCard || permissionKeyApplies(e))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        answer(deny);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== " " || !spaceHeld) return;
      spaceHeld = false;
      e.preventDefault();
    };
    // Capture, so Escape answers here before it reaches the stop shortcut.
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [question]);

  const order = (o: PermissionOption) => ["allow_once", "allow_always", "reject_once", "reject_always"].indexOf(o.kind);

  return (
    <div
      ref={card} tabIndex={-1} class={`permission${dangerous ? " is-dangerous" : ""}`} role="group" aria-label={`Permission: ${item.title}`}
    >
      {/* One pass of light round the edge as the card opens (permission-edge in chat.css). */}
      <svg class="permission-edge" aria-hidden="true" focusable="false"><rect width="100%" height="100%" rx={EDGE_RADIUS} pathLength={1} /></svg>
      {/* A subagent's step: it asks here, in the same chat, and says so. */}
      {item.parent && item.subagent ? <p class="permission-from micro">Asked by the {item.subagent} subagent</p> : null}
      <p class="permission-title">{item.title}</p>
      {item.reason ? <p class="permission-reason">{item.reason}</p> : null}
      {hunks ? (
        <div class="permission-diff">
          <HunkDiff hunks={hunks} taken={hunks.map((_, i) => !left.includes(i))} onToggle={toggle} locked={!live.length} />
        </div>
      ) : item.diff ? <div class="permission-diff"><Diff oldText={item.diff.oldText} newText={item.diff.newText} /></div> : null}
      {!item.diff && !hunks && item.output ? <pre class="tool-output">{item.output}</pre> : null}
      <div class="permission-actions">
        {[...options].sort((a, b) => order(a) - order(b)).map((o) => (
          <button
            key={o.optionId} type="button" ref={o === shownAllow ? allowButton : undefined}
            class={o === shownAllow ? "button-primary" : "button-quiet"}
            disabled={noneTaken && isAllow(o)}
            onClick={() => answer(o)}
          >
            {o === shownAllow ? <Roll>{partial ? "Allow selected" : String(label(o))}</Roll> : label(o)}
            {o === shownAllow && !dangerous ? <kbd>Enter</kbd> : o === shownDeny ? <kbd>Esc</kbd> : null}
          </button>
        ))}
        {hunks ? (
          <span class="permission-count" aria-live="polite">{hunks.length - left.length} of {hunks.length} changes</span>
        ) : null}
      </div>
    </div>
  );
}
