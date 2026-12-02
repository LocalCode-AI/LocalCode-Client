import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { activeId } from "../state/app";
import { askBtw, askInChat, btwCards, btwOf, closeBtw, pageBtw, stopBtw, type BtwEntry } from "../state/btw";
import { focusColumn } from "../state/split";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { useLeaving } from "./motion";

/**
 * A side question (/btw) as a floating card over the chat, just above the composer. Ink like every
 * floating thing, and a hollow knot beside its label: a question off the thread, which the chat
 * does not keep. The answer streams in; ← and → page through this session's side questions; the
 * field asks another; "Ask in the chat" sends the question to the chat for real; Escape closes it.
 * One card per chat: in the grid each tile has its own.
 */
export function BtwCard({ id }: { id: string }): JSX.Element | null {
  const card = btwOf(id, btwCards.value);
  const { shown, leaving, onAnimationEnd } = useLeaving(card.open ? card : null);
  if (!shown) return null;
  return (
    <div class="btw-anchor">
      <BtwPanel id={id} card={shown} leaving={leaving} onAnimationEnd={onAnimationEnd} />
    </div>
  );
}

function BtwPanel({ id, card, leaving, onAnimationEnd }: {
  id: string; card: ReturnType<typeof btwOf>; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const entry: BtwEntry | undefined = card.entries[card.index];
  const many = card.entries.length > 1;

  // Opened by the key, /btw or a new question: the field takes the focus (the open chat's only).
  useEffect(() => {
    if (!leaving && activeId.value === id) field.current?.focus();
  }, [card.focus]);

  const close = () => closeBtw(id);
  const ask = () => {
    const q = draft.trim();
    if (!q) return;
    setDraft("");
    void askBtw(id, q);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    // ← and → page, unless the caret is in the field with text to move through.
    const inField = e.target === field.current;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (!inField || !draft) && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      pageBtw(id, e.key === "ArrowLeft" ? -1 : 1);
    }
  };

  return (
    <section
      class={`btw${entry?.status === "asking" ? " is-asking" : ""}${leaving ? " is-leaving" : ""}`} role="dialog" aria-label="Side question" inert={leaving || undefined}
      onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown} onPointerDown={() => focusColumn(id)}
    >
      <header class="btw-head">
        <span class="btw-knot" aria-hidden="true" />
        <span class="btw-label">Side question</span>
        <span class="btw-kept micro">not kept in the chat</span>
        <span class="btw-tools">
          {many ? (
            <span class="btw-pager">
              <button type="button" class="icon-button btw-page" aria-label="Earlier side question" title="Earlier (←)" disabled={card.index === 0} onClick={() => pageBtw(id, -1)}>
                <Icon name="chevron-right" size={14} />
              </button>
              <span class="btw-count micro" aria-live="polite">{card.index + 1} of {card.entries.length}</span>
              <button type="button" class="icon-button" aria-label="Later side question" title="Later (→)" disabled={card.index === card.entries.length - 1} onClick={() => pageBtw(id, 1)}>
                <Icon name="chevron-right" size={14} />
              </button>
            </span>
          ) : null}
          <button type="button" class="icon-button btw-close" aria-label="Close" title="Close (Esc)" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </span>
      </header>
      {entry ? <BtwEntryView key={entry.id} entry={entry} onStop={() => stopBtw(id)} /> : (
        <p class="btw-empty">Ask about this chat without adding to it. The model gets no tools for this.</p>
      )}
      <footer class="btw-foot">
        <input
          ref={field} class="btw-field" type="text" value={draft} maxLength={4000} spellcheck={false}
          placeholder={entry ? "Ask another side question…" : "Ask a side question…"} aria-label="Side question"
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); ask(); } }}
        />
        {entry && entry.status !== "asking" ? (
          <button type="button" class="text-button btw-into" title="Send this question to the chat as a message" onClick={() => void askInChat(id)}>
            Ask in the chat
          </button>
        ) : null}
      </footer>
    </section>
  );
}

function BtwEntryView({ entry, onStop }: { entry: BtwEntry; onStop: () => void }): JSX.Element {
  const asking = entry.status === "asking";
  return (
    <div class="btw-entry">
      <p class="btw-question">{entry.question}</p>
      <div class="btw-answer" aria-live="polite" aria-busy={asking}>
        {entry.answer ? <Markdown text={entry.answer} streaming={asking} /> : null}
        {asking && !entry.answer ? (
          <p class="btw-wait"><span class="sweep">Thinking</span>
            <button type="button" class="text-button btw-stop" onClick={onStop}>Stop</button>
          </p>
        ) : null}
        {entry.status === "stopped" ? <p class="btw-note">Stopped.</p> : null}
        {entry.status === "error" ? <p class="btw-note is-error" role="alert">{entry.error}</p> : null}
      </div>
    </div>
  );
}
