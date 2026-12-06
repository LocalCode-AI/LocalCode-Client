import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { acceptEdits, readAcceptEdits, setAcceptEdits } from "../state/acceptEdits";
import { showNote } from "../state/ui";

// The composer's switch for accept edits (state/acceptEdits.ts): a quiet chip that lights up while
// file changes in this folder go through without asking.

export function AcceptEditsChip({ chatId }: { chatId: string }): JSX.Element {
  const on = acceptEdits.value.get(chatId) === true;
  useEffect(() => { void readAcceptEdits(chatId); }, [chatId]);
  const title = on
    ? "Accepting edits: file changes in this folder go through without asking. Commands still ask. Click to ask again."
    : "Accept edits: let file changes in this folder go through without asking, as in Claude Code. Commands still ask.";
  return (
    <button type="button" class={`accept-chip${on ? " is-on" : ""}`} aria-pressed={on} title={title}
      onClick={async () => {
        const e = await setAcceptEdits(chatId, !on);
        if (e) showNote(e, 5000);
        else showNote(on ? "Edits ask again" : "Accepting edits in this chat");
      }}>
      <span class="accept-dot" aria-hidden="true" />{on ? "Accepting edits" : "Accept edits"}
    </button>
  );
}
