import { signal } from "@preact/signals";
import { render, type JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionEase, motionMs, motionOff } from "./motion";

// The startup sequence: the L draws itself, the name comes in, both shrink onto the sidebar's
// brand while the app fades in underneath. It never blocks: the app is there from the start.

const WORD = "LocalCode";
// The line under the name, in the display serif.
const SUBLINE = "Your code, on your machine.";
// Room between the name and its line, in px.
const SUB_GAP = 18;
// The lockup is the sidebar brand drawn three times as large, so it lands on it exactly.
const SCALE = 3;
// How far the thread lines travel (intro-drift in motion.css).
const DRIFT_PX = 64;

// A reload restarts the scripts, so the window's session also remembers that it played.
const PLAYED_KEY = "localcode.introPlayed";
let played = false;
let running = false;
let skipNow: (() => void) | null = null;

/** While the intro is on screen; what waits for it (the update's dialogs) reads this. */
export const introShowing = signal(false);

function playedThisSession(): boolean {
  try { return sessionStorage.getItem(PLAYED_KEY) === "1"; } catch { return false; }
}

/** Once per launch of the window (not on a reload), and never with motion off or reduced. */
export function introWanted(): boolean {
  return !played && !playedThisSession() && !motionOff();
}

/** While it plays; what shows up underneath meanwhile counts as there from the start. */
export function introPlaying(): boolean {
  return running;
}

/**
 * Call right after the app's first render, before the first paint. `updatedTo`: the first start of
 * a new version, which the line under the name says instead.
 */
export function playIntro(opts: { updatedTo?: string } = {}): void {
  if (!introWanted()) return;
  played = true;
  running = true;
  introShowing.value = true;
  try { sessionStorage.setItem(PLAYED_KEY, "1"); } catch { /* the module flag still holds for this load */ }
  const root = document.documentElement;
  root.classList.add("intro-hold");
  const host = document.createElement("div");
  document.body.append(host);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    running = false;
    introShowing.value = false;
    skipNow = null;
    root.classList.remove("intro-hold", "intro-reveal");
    render(null, host);
    host.remove();
  };
  render(<Intro end={end} sub={opts.updatedTo ? `Updated to ${opts.updatedTo}` : SUBLINE} />, host);
}

/** Straight to the end state (a key, a click, or the animations setting turned out to be off). */
export function skipIntro(): void {
  skipNow?.();
}

function Intro({ end, sub: line }: { end: () => void; sub: string }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const lockup = useRef<HTMLSpanElement>(null);
  const mark = useRef<SVGSVGElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const sub = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = box.current!, brand = lockup.current!;
    const root = document.documentElement;
    const anims: Animation[] = [];
    let timer: number | undefined;
    const stop = () => {
      for (const a of anims) a.onfinish = null;
      end();
    };
    const skip = () => { stop(); finishAppReveals(); };
    skipNow = skip;
    window.addEventListener("keydown", skip, true);
    const canvases = [...fields.current!.querySelectorAll("canvas")];
    // The serif line under the name joins a frame later, so the first frame lays out no display face.
    const showSub = requestAnimationFrame(() => sub.current?.classList.add("is-shown"));
    const cleanup = () => {
      window.removeEventListener("keydown", skip, true);
      cancelAnimationFrame(showSub);
      clearTimeout(timer);
      // Give the bitmaps back now rather than whenever the detached canvases are collected.
      for (const c of canvases) { c.width = 0; c.height = 0; }
    };
    // Without Web Animations there is no intro, only the plain window.
    if (typeof brand.animate !== "function") { queueMicrotask(stop); return cleanup; }

    for (const c of canvases) drawField(c, c.classList.contains("is-far"));

    const W = window.innerWidth, H = window.innerHeight;
    const b = brand.getBoundingClientRect();
    const m = mark.current!.getBoundingClientRect();
    const markMid = m.left + m.width / 2 - b.left;
    const top = (H - b.height * SCALE) / 2;
    sub.current!.style.top = `${top + b.height * SCALE + SUB_GAP}px`;
    const alone = `translate(${W / 2 - markMid * SCALE}px, ${top}px) scale(${SCALE})`;
    const centred = `translate(${(W - b.width * SCALE) / 2}px, ${top}px) scale(${SCALE})`;
    const target = document.querySelector(".sidebar .brand")?.getBoundingClientRect();
    const landed: Keyframe = target ? { transform: `translate(${target.left}px, ${target.top}px)` } : { transform: centred, opacity: 0 };

    const word = motionMs("--intro-word"), hand = motionMs("--intro-hand");
    const total = hand + motionMs("--intro-fly");
    // The lockup re-centres in step with the letters coming in, then glides onto the sidebar.
    const glide = motionEase("--ease-in-out"), land = motionEase("--spring");
    // An empty animation as the clock for the hand-over, so it runs on the same timeline as the rest.
    const clock = el.animate([], { duration: hand });
    clock.onfinish = () => {
      root.classList.replace("intro-hold", "intro-reveal");
      el.classList.add("is-out");
    };
    const fly = brand.animate([
      { transform: alone, offset: 0 },
      { transform: alone, offset: word / total, easing: glide },
      { transform: centred, offset: hand / total, easing: land },
      { ...landed, offset: 1 },
    ], { duration: total, fill: "forwards" });
    fly.onfinish = stop;
    anims.push(clock, fly);
    // A window that starts hidden may hold its animations back; the app must still show.
    timer = window.setTimeout(skip, total * 4);
    return cleanup;
  }, []);

  const letters = [...WORD];
  return (
    <div ref={box} class="intro" aria-hidden="true" onPointerDown={() => skipNow?.()}>
      <div ref={fields} class="intro-fields">
        <canvas class="intro-field is-far" />
        <canvas class="intro-field" />
      </div>
      <span ref={lockup} class="brand intro-brand">
        <svg ref={mark} class="logo-mark intro-mark" width={18} height={18} viewBox="0 0 22 22" fill="currentColor" focusable="false">
          <rect class="intro-stem" x="5" y="2" width="2" height="18" />
          <rect class="intro-foot" x="5" y="18" width="11" height="2" />
        </svg>
        <span class="intro-word">
          {letters.map((ch, i) => <span key={i} class="intro-letter" style={{ "--i": i }}>{ch}</span>)}
          <span class="sweep">{letters.map((ch, i) => <span key={i}>{ch}</span>)}</span>
        </span>
      </span>
      <p ref={sub} class="intro-sub">{line}</p>
    </div>
  );
}

/** Thin vertical thread lines, some ending in a knot; drawn once, the compositor moves them. */
function drawField(c: HTMLCanvasElement, far: boolean): void {
  const g = c.getContext("2d");
  if (!g) return;
  // 1x density: faint 1 px lines gain nothing from more pixels, and memory stays small.
  const w = window.innerWidth, h = window.innerHeight + DRIFT_PX;
  c.width = w;
  c.height = h;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--text-ghost").trim();
  // A fixed seed: the same quiet field every start.
  let seed = far ? 11 : 23;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const count = Math.round(w / (far ? 36 : 72));
  for (let i = 0; i < count; i++) {
    const x = Math.round(rand() * w);
    const len = 30 + rand() * (far ? 90 : 180);
    const y = rand() * h - len / 2;
    g.globalAlpha = (far ? 0.2 : 0.35) + rand() * 0.2;
    g.fillRect(x, y, 1, len);
    if (rand() < 0.3) g.fillRect(x - 1, y + len, 3, 3);
  }
}

/** On a skip, the app's own entrances (the empty state's reveal) jump to their end too. */
function finishAppReveals(): void {
  const app = document.getElementById("app");
  if (!app || typeof document.getAnimations !== "function") return;
  for (const a of document.getAnimations()) {
    const target = (a.effect as KeyframeEffect | null)?.target;
    if (!target || !app.contains(target)) continue;
    try {
      if (Number.isFinite(a.effect?.getComputedTiming().endTime as number)) a.finish();
    } catch { /* already done */ }
  }
}
