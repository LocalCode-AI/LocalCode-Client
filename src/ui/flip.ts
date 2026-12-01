import { motionEase, motionMs, motionOff } from "./motion";

/**
 * FLIP for a list that reorders: given where each keyed element was (offsetTop, from the last
 * call), slide the moved ones from there to where they are now. Returns the new positions.
 */
export function flip(els: Map<string, HTMLElement>, before: Map<string, number>, animate: boolean): Map<string, number> {
  const after = new Map<string, number>();
  const moved: Array<[HTMLElement, number]> = [];
  for (const [key, el] of els) {
    const y = el.offsetTop;
    after.set(key, y);
    const was = before.get(key);
    // A row still sliding from the last move goes on from where it is seen.
    const seen = animate && !motionOff() ? takeOver(el) : 0;
    if (was !== undefined && was + seen !== y) moved.push([el, was + seen - y]);
  }
  if (!animate || !moved.length || motionOff()) return after;
  const timing = { duration: motionMs("--dur-3"), easing: motionEase("--spring") };
  for (const [el, dy] of moved) slide(el, dy, timing);
  return after;
}

/**
 * How far `el` is drawn from its place right now by a slide still running, and that slide
 * stopped: a new slide then starts from where the element is seen, never from where it was headed.
 */
export function takeOver(el: HTMLElement, base = 0): number {
  if (typeof el.getAnimations !== "function") return 0;
  // Only the slides this file starts (script animations of transform), never a CSS animation or
  // transition on the same element (a row's grow-in, the indicator's fade).
  const running = el.getAnimations().filter((a) => (a.playState === "running" || a.playState === "paused")
    && !("animationName" in a) && !("transitionProperty" in a)
    && (a.effect as KeyframeEffect | null)?.getKeyframes().some((k) => "transform" in k));
  if (!running.length) return 0;
  const m = getComputedStyle(el).transform;
  const ty = m && m !== "none" ? new DOMMatrixReadOnly(m).m42 : base;
  for (const a of running) a.cancel();
  return ty - base;
}

/**
 * Slides `el` from `dy` px above or below its place back to it. `base` is a transform the element
 * keeps at rest (the indicator's own place): the slide moves relative to it, and ends on it, so an
 * interrupted or finished slide always leaves the element where its style puts it.
 */
export function slide(el: HTMLElement, dy: number, timing: KeyframeAnimationOptions, base = ""): void {
  if (typeof el.animate !== "function") return;
  el.animate([{ transform: `${base} translateY(${dy}px)`.trim() }, { transform: base || "none" }], timing);
}
