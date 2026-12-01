import { motionEase, motionMs, motionOff } from "./motion";

// A running step's title decodes once when the step starts: it grows from the left like a terminal
// writing it, a few random glyphs running ahead of the real text, then settles to plain text.

const GLYPHS = "abcdefghijklmnopqrstuvwxyz0123456789/_-+=<>*#:.";
// How many glyphs run ahead of the revealed text.
const AHEAD = 3;

/** A glyph for position `i` at reveal step `step`: random-looking, but the same for the same moment. */
function glyph(i: number, step: number): string {
  let h = (i + 1) * 374761393 + (step + 1) * 668265263;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return GLYPHS[((h ^ (h >>> 16)) >>> 0) % GLYPHS.length];
}

/** The title at `progress` (0 to 1): the revealed part is the real text, spaces stay spaces. */
export function decodeFrame(text: string, progress: number): string {
  if (progress >= 1) return text;
  const shown = Math.floor(Math.max(0, progress) * text.length);
  const end = Math.min(text.length, shown + AHEAD);
  let out = "";
  for (let i = 0; i < end; i++) out += i < shown || /\s/.test(text[i]) ? text[i] : glyph(i, shown);
  return out;
}

function textNodes(el: Element): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

/**
 * Decodes the title of a step that just started. The text nodes stay Preact's: each frame writes
 * into them, and whatever Preact puts there meanwhile (a changed title, a row that became a
 * button) is taken as the new truth. Timed by an animation, so it pauses and seeks like the rest.
 */
export function decodeTitle(step: HTMLElement): void {
  if (motionOff() || typeof step.animate !== "function") return;
  const find = () => step.querySelector<HTMLElement>(":scope > .tool-row .tool-title");
  let title = find();
  if (!title) return;
  let nodes = textNodes(title);
  let truth = nodes.map((n) => n.data);
  let written = [...truth];
  // Read the progress off an empty animation, paced like the other small openings.
  const clock = step.animate([], { duration: motionMs("--dur-2"), easing: motionEase("--ease-flat") });
  let raf = 0;

  // While the glyphs run, the row is named by its real text, so a focused row or a screen reader's
  // cursor on it reads the title, not the noise.
  let named: Element | null = null;
  const name = (text: string | null) => {
    const row = text === null ? null : title?.closest(".tool-row") ?? null;
    if (named && named !== row) named.removeAttribute("aria-label");
    named = row;
    if (row && text !== null) row.setAttribute("aria-label", text);
  };
  const draw = (progress: number) => {
    const now = find();
    if (now !== title) {
      if (!now) return;
      title = now;
      nodes = textNodes(now);
      truth = nodes.map((n) => n.data);
      written = [...truth];
    }
    nodes.forEach((n, i) => { if (n.data !== written[i]) truth[i] = n.data; });
    name(progress >= 1 ? null : truth.join(""));
    const out = decodeFrame(truth.join(""), progress);
    let at = 0;
    nodes.forEach((n, i) => {
      const part = out.slice(at, at + truth[i].length);
      at += truth[i].length;
      if (n.data !== part) n.data = part;
      written[i] = part;
    });
  };
  const finish = () => {
    cancelAnimationFrame(raf);
    if (step.isConnected) draw(1);
  };
  const loop = () => {
    if (!step.isConnected || clock.playState === "finished" || clock.playState === "idle") return finish();
    draw(clock.effect?.getComputedTiming().progress ?? 1);
    raf = requestAnimationFrame(loop);
  };
  // The first frame before the first paint, so the full title never flashes.
  draw(0);
  raf = requestAnimationFrame(loop);
  clock.onfinish = finish;
}
