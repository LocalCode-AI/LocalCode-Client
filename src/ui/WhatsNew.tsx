import type { JSX } from "preact";
import { dismissUpdated, formatNotes, justUpdated, leaving } from "../state/update";
import { Markdown, openLink } from "./Markdown";
import { Roll, useLeaving } from "./motion";
import { UpdateLayer, useAfterIntro } from "./UpdateDialog";

// The first start of a new version: after the intro has said "Updated to", the notes of what
// changed, once. Escape, a click beside it or Continue closes it.

const RELEASES = "https://github.com/LocalCode-AI/LocalCode-Client/releases/tag/v";

export function WhatsNewHost(): JSX.Element | null {
  const u = justUpdated.value;
  // A moment after "Updated to" has landed in the sidebar.
  const free = useAfterIntro("--dur-4");
  const open = u && free && !leaving.value ? u : null;
  const { shown, leaving: going, onAnimationEnd } = useLeaving(open);
  if (!shown) return null;
  return <WhatsNew update={shown} leaving={going} onAnimationEnd={onAnimationEnd} />;
}

export function WhatsNew({ update, leaving: going = false, onAnimationEnd = () => {} }: {
  update: { version: string; notes: string | null }; leaving?: boolean; onAnimationEnd?: (e: AnimationEvent) => void;
}): JSX.Element {
  const notes = formatNotes(update.notes);
  return (
    <UpdateLayer label={`What's new in ${update.version}`} leaving={going} onClose={dismissUpdated} onAnimationEnd={onAnimationEnd} class="is-updated">
      <div class="update-body">
        <p class="update-kicker update-in micro" style={{ "--i": 0 }}>
          <svg class="update-kicker-check" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor"
            stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" focusable="false" aria-hidden="true">
            <path d="M3.5 8.5 6.5 11.5 12.5 4.75" pathLength={1} />
          </svg>
          {`Updated to ${update.version}`}
        </p>
        <h2 class="update-title">
          <span class="uw" style={{ "--i": 0.5 }}>What's</span>{" "}
          <em class="uw" style={{ "--i": 1 }}>new</em>
        </h2>
        {notes ? (
          <section class="update-notes update-in" style={{ "--i": 2 }} aria-label="Changes">
            <Markdown text={notes} />
          </section>
        ) : (
          <p class="update-line update-in" style={{ "--i": 2 }}>
            This version came without notes here.{" "}
            <button type="button" class="text-button" onClick={() => openLink(`${RELEASES}${update.version}`)}>Open the release notes</button>
          </p>
        )}
      </div>
      <div class="update-actions update-in" style={{ "--i": 3 }}>
        <button type="button" class="button-primary" onClick={dismissUpdated}><Roll>Continue</Roll></button>
      </div>
    </UpdateLayer>
  );
}
