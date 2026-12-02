import type { JSX } from "preact";
import type { ChatSearchHit } from "../acp/types";
import { activeId } from "../state/app";
import { openHit, type ContentSearch } from "../state/search";
import { commandKey } from "../keys";
import { agentName } from "./Empty";
import { baseName } from "./files";
import { around, Marked } from "./Marked";

// What the full text search found (state/search.ts): a chat's title, where it lives, and the line
// it was found in with the words lit up. The palette shows the same hits as its own section.

/** The sidebar is narrow: its lines start this many characters before the first found word. */
const SIDE_LEAD = 18;

/** Where a found chat lives: a quick chat, a folder, another agent in a folder. */
export function hitPlace(h: Pick<ChatSearchHit, "kind" | "cwd" | "agent">): string {
  if (h.kind === "chat") return "Chat";
  return h.agent ? `${agentName(h.agent)} in ${baseName(h.cwd)}` : baseName(h.cwd);
}

/** Only what a title filter does not show already: the chats found in what was said. */
export const messageHits = (found: ContentSearch): ChatSearchHit[] => found.hits.filter((h) => h.where === "message");

/** Who said the found line: you, the answer, or only the title matched. */
export const hitWho = (h: Pick<ChatSearchHit, "where" | "role">): string => (h.where === "title" ? "Title" : h.role === "user" ? "You" : "Answer");

/**
 * The sidebar's search, inside the chats: under the title matches, each chat that has the words
 * in what was said. A click opens it at the place (beside the open chat with Ctrl or Cmd).
 */
export function SidebarHits({ found }: { found: ContentSearch }): JSX.Element | null {
  const hits = messageHits(found);
  if (found.error) return <p class="side-none side-found-none">{found.error}</p>;
  if (!hits.length) return null;
  return (
    <section class={`side-group side-found${found.busy ? " is-busy" : ""}`} aria-label="Found in chats">
      <h2 class="side-group-name">In messages</h2>
      {hits.map((h, i) => (
        <button
          key={h.id} type="button" class={`side-hit${h.id === activeId.value ? " is-open" : ""}`} style={{ "--n": i }}
          title={`${h.title}, ${hitPlace(h)}`}
          onClick={(e) => openHit(h, found.terms, commandKey(e))}
        >
          <span class="side-hit-head">
            <span class="side-hit-title">{h.title}</span>
            <span class="side-hit-place">{hitPlace(h)}</span>
          </span>
          <Marked class="side-hit-line" {...around(h.snippet, h.marks, SIDE_LEAD)} />
        </button>
      ))}
    </section>
  );
}
