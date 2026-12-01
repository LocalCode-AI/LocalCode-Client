import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

// Motion helpers. Durations and curves live in styles/motion.css; scripts read them from there.

const MOTION_KEY = "localcode.motion";

/** True with the `animations` setting off (body class `no-motion`) or with reduced motion. */
export function motionOff(): boolean {
  if (document.body.classList.contains("no-motion")) return true;
  const mm = globalThis.matchMedia;
  return typeof mm === "function" && mm("(prefers-reduced-motion: reduce)").matches;
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** A duration token in milliseconds, e.g. `motionMs("--dur-3")`. */
export function motionMs(name: string): number {
  const v = token(name);
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 0;
  return v.endsWith("ms") ? n : n * 1000;
}

/** A distance token in px, e.g. `motionPx("--rise")`. */
export function motionPx(name: string): number {
  const n = parseFloat(token(name));
  return Number.isFinite(n) ? n : 0;
}

/** A curve token for the Web Animations API, e.g. `motionEase("--spring")`. */
export function motionEase(name: string): string | undefined {
  return token(name) || undefined;
}

/** The agent answers late, so the last known `animations` setting decides how the window starts. */
export function rememberMotion(on: boolean): void {
  try { localStorage.setItem(MOTION_KEY, on ? "on" : "off"); } catch { /* not kept: the next start just animates */ }
}

export function applyMotionPref(): void {
  let off = false;
  try { off = localStorage.getItem(MOTION_KEY) === "off"; } catch { /* unknown counts as on */ }
  document.body.classList.toggle("no-motion", off);
}

/**
 * Keeps something on the page while it plays its closing animation. `shown` is the value to draw
 * (the last one while leaving), `leaving` asks for the closing class; the element's own
 * animationend then takes it away. With motion off it goes at once.
 */
export function useLeaving<T>(value: T | null | undefined | false): {
  shown: T | null; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
} {
  const last = useRef<T | null>(null);
  const [, redraw] = useState(0);
  if (value) last.current = value;
  else if (last.current !== null && motionOff()) last.current = null;
  const leaving = !value && last.current !== null;
  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.target !== e.currentTarget || value || last.current === null) return;
    last.current = null;
    redraw((n) => n + 1);
  };
  return { shown: value || last.current, leaving, onAnimationEnd };
}

/** Rows that open (grid rows from 0fr) and close back into their row; the content stays for the way out. */
export function Collapse({ open, fade, id, children }: { open: boolean; fade?: boolean; id?: string; children: ComponentChildren }): JSX.Element | null {
  const { shown, leaving, onAnimationEnd } = useLeaving(open);
  const kept = useRef<ComponentChildren>(null);
  if (open) kept.current = children;
  if (!shown) return null;
  return (
    <div id={id} class={`collapse${fade ? " with-fade" : ""}${leaving ? " is-leaving" : ""}`} inert={leaving || undefined} onAnimationEnd={onAnimationEnd}>
      <div class="collapse-inner">{open ? children : kept.current}</div>
    </div>
  );
}

/** Two states in one spot that cross-fade (copy and check, send and stop). */
export function Swap({ on, off, onIs }: { on: ComponentChildren; off: ComponentChildren; onIs: boolean }): JSX.Element {
  return (
    <span class="swap">
      <span class={onIs ? undefined : "is-on"}>{off}</span>
      <span class={onIs ? "is-on" : undefined}>{on}</span>
    </span>
  );
}

// Pages switched to after the window first showed get the short cross-fade; the first one is the intro's.
let started = false;
export function markStarted(): void { started = true; }

/** " page-in" for a page that was switched to, decided once when it mounts. */
export function usePageIn(): string {
  const [cls] = useState(() => (started ? " page-in" : ""));
  return cls;
}

/**
 * The thread grows down to a new step: the line from the last knot, then the knot settles in.
 * Only the new step and the one above it are touched, through data attributes and custom
 * properties Preact does not manage, and only until the animation ends.
 */
export function growStep(step: HTMLElement, elapsed: number): void {
  const knot = step.querySelector<HTMLElement>(":scope > .knot");
  const line = getComputedStyle(step, "::before");
  const hasLine = line.display !== "none" && line.content !== "none";
  if (!knot && !hasLine) return;
  const prev = step.previousElementSibling as HTMLElement | null;
  const prevKnot = prev?.querySelector<HTMLElement>(":scope > .knot");
  let mode = "";
  if (prev && prevKnot && hasLine) {
    // Where the line meets the knot above (as the static CSS draws it), and how much line hangs below it.
    const prevTop = parseFloat(getComputedStyle(prev, "::before").top) || 0;
    const cut = prevKnot.offsetTop + 4;
    const tail = prev.offsetHeight - cut;
    const top = parseFloat(line.top) || 0;
    const height = parseFloat(line.height) || 0;
    prev.style.setProperty("--grow-cut", `${Math.max(0, cut - prevTop)}px`);
    step.style.setProperty("--grow-top", `${top - tail}px`);
    step.style.setProperty("--grow-h", `${height + tail}px`);
    mode = "tail";
  }
  // A row that replaced a growing one picks up where it was.
  if (elapsed > 0) step.style.setProperty("--grow-elapsed", `${Math.round(elapsed)}ms`);
  step.dataset.grow = mode;
  const last = knot ? "knot-in" : "thread-grow";
  const done = (e: AnimationEvent) => {
    if (e.animationName !== last) return;
    step.removeEventListener("animationend", done);
    delete step.dataset.grow;
    step.style.removeProperty("--grow-top");
    step.style.removeProperty("--grow-h");
    step.style.removeProperty("--grow-elapsed");
    prev?.style.removeProperty("--grow-cut");
  };
  step.addEventListener("animationend", done);
}

/**
 * A number that counts to its new value when it changes (token usage). The text node stays
 * Preact's; the count writes into it, timed by an empty animation on the token curve.
 */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const el = ref.current!;
    const text = el.firstChild as Text | null;
    const from = shown.current;
    const put = (n: number) => { shown.current = n; if (text) text.data = format(n); };
    if (from === value || !text || motionOff() || typeof el.animate !== "function") { put(value); return; }
    put(from);
    const clock = el.animate([], { duration: motionMs("--dur-3"), easing: motionEase("--ease-out") });
    let raf = 0;
    const tick = () => {
      if (clock.playState === "finished" || clock.playState === "idle") return put(value);
      put(from + (value - from) * (clock.effect?.getComputedTiming().progress ?? 1));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    clock.onfinish = () => { cancelAnimationFrame(raf); put(value); };
    // A newer value counts on from wherever this one got to.
    return () => { cancelAnimationFrame(raf); clock.onfinish = null; clock.cancel(); };
  }, [value]);
  return <span ref={ref}>{format(value)}</span>;
}

/**
 * A label that rolls on hover: a second copy comes up from below. A text's copy is drawn by CSS
 * (so the text and the accessible name stay single); an icon's is a hidden second icon.
 */
export function Roll({ children }: { children: ComponentChildren }): JSX.Element {
  if (typeof children === "string") {
    return <span class="roll"><span class="roll-inner" data-roll={children}>{children}</span></span>;
  }
  return (
    <span class="roll">
      <span class="roll-inner"><span>{children}</span><span aria-hidden="true">{children}</span></span>
    </span>
  );
}

// The send button's pull: a fraction of the pointer's offset, at most a few px, within a margin around it.
const MAGNET_REACH = 40;
const MAGNET_SHARE = 0.2;
const MAGNET_MAX = 4;

/**
 * Pulls `target` a little toward the pointer while it is near (fine pointers, motion on). `slot`
 * is its untransformed place, measured instead of the moving button; `zone` hears the pointer.
 */
export function useMagnet(slot: RefObject<HTMLElement | null>, target: RefObject<HTMLElement | null>, zone: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const area = zone.current, el = target.current;
    const mm = globalThis.matchMedia;
    if (!area || !el || typeof mm !== "function" || !mm("(hover: hover) and (pointer: fine)").matches) return;
    let raf = 0, x = 0, y = 0, pulled = false;
    const release = () => {
      if (!pulled) return;
      pulled = false;
      el.classList.remove("is-pulled");
      el.style.removeProperty("--mx");
      el.style.removeProperty("--my");
    };
    const update = () => {
      raf = 0;
      const box = slot.current?.getBoundingClientRect();
      if (!box || motionOff()) return release();
      const dx = x - (box.left + box.width / 2), dy = y - (box.top + box.height / 2);
      if (Math.abs(dx) > box.width / 2 + MAGNET_REACH || Math.abs(dy) > box.height / 2 + MAGNET_REACH) return release();
      const pull = (d: number) => `${Math.max(-MAGNET_MAX, Math.min(MAGNET_MAX, d * MAGNET_SHARE)).toFixed(1)}px`;
      pulled = true;
      el.classList.add("is-pulled");
      el.style.setProperty("--mx", pull(dx));
      el.style.setProperty("--my", pull(dy));
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(update);
    };
    const leave = () => { cancelAnimationFrame(raf); raf = 0; release(); };
    area.addEventListener("pointermove", move, { passive: true });
    area.addEventListener("pointerleave", leave);
    return () => {
      area.removeEventListener("pointermove", move);
      area.removeEventListener("pointerleave", leave);
      leave();
    };
  }, []);
}

/** WebKit (macOS, Linux) gets reveals without blur; see `--reveal` in motion.css. */
export function markPlatform(): void {
  const ua = navigator.userAgent;
  const webkit = ua.includes("AppleWebKit") && !/Chrome|Chromium|Edg\//.test(ua);
  document.documentElement.classList.toggle("platform-webkit", webkit);
}
