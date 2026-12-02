import { rangeOf } from "../state/search";
import { motionMs, motionOff } from "./motion";

// The jump to what the search found (state/search.ts) in a chat just opened: the found word comes
// to a third of the way down the view, lit up like a find in a browser, and a quiet ring of light
// round it fades in and out once, so the eye lands there. Only opacity moves; with motion off the
// ring is skipped and the word stays lit.

/** The name of the found word's highlight (::highlight(lc-found) in search.css). */
export const FOUND_HIGHLIGHT = "lc-found";
/** Where in the view the found word lands, from the top. */
const AT = 0.36;

type Highlights = { set(name: string, h: unknown): void; delete(name: string): void };
const highlights = (): Highlights | null => {
  const css = (globalThis as { CSS?: { highlights?: Highlights } }).CSS;
  return css?.highlights && typeof (globalThis as { Highlight?: unknown }).Highlight === "function" ? css.highlights : null;
};

/** Takes the found word's light away (a click in the chat, another chat). */
export function clearFound(): void {
  highlights()?.delete(FOUND_HIGHLIGHT);
}

/**
 * Scrolls `scroll` so the `occurrence`-th `term` in the message `itemId` (or the message itself)
 * sits near the top third of the view, and lights it up. False when the message is not there.
 */
export function revealFound(scroll: HTMLElement, column: HTMLElement, found: { itemId: string; term: string; occurrence: number }): boolean {
  const el = column.querySelector<HTMLElement>(`[data-item="${CSS.escape(found.itemId)}"]`);
  if (!el) return false;
  const hit = rangeOf(el, found.term, found.occurrence);
  // A range that cannot say where it is (an old engine) is no use for the light either.
  const range = hit && typeof hit.getBoundingClientRect === "function" ? hit : null;
  const word = range?.getBoundingClientRect();
  const box = word && (word.width || word.height) ? word : el.getBoundingClientRect();
  const view = scroll.getBoundingClientRect();
  scroll.scrollTop += box.top - view.top - scroll.clientHeight * AT;
  clearFound();
  const hl = highlights();
  if (range && hl) hl.set(FOUND_HIGHLIGHT, new (globalThis as unknown as { Highlight: new (r: Range) => unknown }).Highlight(range));
  if (!range || motionOff()) return true;
  // The ring lives in the message itself (its bubble, for yours), so it stays on the word when
  // the turns above it are laid out and the view keeps its place.
  const host = el.querySelector<HTMLElement>(":scope > .user-row .user-text, :scope > .user-text") ?? el;
  const now = range.getBoundingClientRect();
  const outer = host.getBoundingClientRect();
  const ring = scroll.ownerDocument.createElement("span");
  ring.className = "found-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.top = `${now.top - outer.top}px`;
  ring.style.left = `${now.left - outer.left}px`;
  ring.style.width = `${now.width}px`;
  ring.style.height = `${now.height}px`;
  host.appendChild(ring);
  const done = () => ring.remove();
  ring.addEventListener("animationend", done, { once: true });
  // Should the animation never run (a hidden window), the ring still goes.
  setTimeout(done, motionMs("--dur-sweep") + motionMs("--dur-3"));
  return true;
}
