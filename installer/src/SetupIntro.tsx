import { render, type JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionEase, motionMs, motionOff } from "../../src/ui/motion";

// The app's startup sequence (src/ui/Intro.tsx), played by the setup: the L draws itself, the name
// comes in letter by letter with one light sweep, a serif line rises under it, then the lockup
// glides onto the brand in the setup's top row while the welcome comes in underneath. Same tokens,
// same timing; a key or a click skips it, and with reduced motion it never plays.

const WORD = "LocalCode";
const SUBLINE = "Your code, on your machine.";
const SUB_GAP = 18;
// The lockup is the top row's brand drawn three times as large, so it lands on it exactly.
const SCALE = 3;
const DRIFT_PX = 64;

let skipNow: (() => void) | null = null;

/**
 * Plays the intro over the window; `handOver` runs when the window underneath starts to come in,
 * `done` when the intro is gone. With motion off both run at once.
 */
export function playSetupIntro(handOver: () => void, done: () => void): void {
  if (motionOff()) {
    handOver();
    done();
    return;
  }
  const root = document.documentElement;
  root.classList.add("intro-hold");
  const host = document.createElement("div");
  document.body.append(host);
  let ended = false, handed = false;
  const hand = () => {
    if (handed) return;
    handed = true;
    root.classList.replace("intro-hold", "intro-reveal");
    handOver();
  };
  const end = () => {
    if (ended) return;
    ended = true;
    skipNow = null;
    hand();
    root.classList.remove("intro-hold", "intro-reveal");
    render(null, host);
    host.remove();
    done();
  };
  render(<Intro hand={hand} end={end} />, host);
}

export function skipSetupIntro(): void {
  skipNow?.();
}

function Intro({ hand, end }: { hand: () => void; end: () => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const lockup = useRef<HTMLSpanElement>(null);
  const mark = useRef<SVGSVGElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const sub = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = box.current!, brand = lockup.current!;
    const anims: Animation[] = [];
    let timer: number | undefined;
    const stop = () => {
      for (const a of anims) a.onfinish = null;
      end();
    };
    const skip = () => {
      stop();
      finishReveals();
    };
    skipNow = skip;
    window.addEventListener("keydown", skip, true);
    const canvases = [...fields.current!.querySelectorAll("canvas")];
    const showSub = requestAnimationFrame(() => sub.current?.classList.add("is-shown"));
    const cleanup = () => {
      window.removeEventListener("keydown", skip, true);
      cancelAnimationFrame(showSub);
      clearTimeout(timer);
      for (const c of canvases) { c.width = 0; c.height = 0; }
    };
    if (typeof brand.animate !== "function") { queueMicrotask(stop); return cleanup; }

    for (const c of canvases) drawField(c, c.classList.contains("is-far"));

    const W = window.innerWidth, H = window.innerHeight;
    const b = brand.getBoundingClientRect();
    const m = mark.current!.getBoundingClientRect();
    const markMid = m.left + m.width / 2 - b.left;
    // A little above the middle, so the serif line under it sits in the middle of the window.
    const top = (H - b.height * SCALE) / 2 - 22;
    sub.current!.style.top = `${top + b.height * SCALE + SUB_GAP}px`;
    const alone = `translate(${W / 2 - markMid * SCALE}px, ${top}px) scale(${SCALE})`;
    const centred = `translate(${(W - b.width * SCALE) / 2}px, ${top}px) scale(${SCALE})`;
    const target = document.querySelector(".setup-top .brand")?.getBoundingClientRect();
    const landed: Keyframe = target ? { transform: `translate(${target.left}px, ${target.top}px)` } : { transform: centred, opacity: 0 };

    const word = motionMs("--intro-word"), handAt = motionMs("--intro-hand");
    const total = handAt + motionMs("--intro-fly");
    const glide = motionEase("--ease-in-out"), land = motionEase("--spring");
    const clock = el.animate([], { duration: handAt });
    clock.onfinish = () => {
      hand();
      el.classList.add("is-out");
    };
    const fly = brand.animate([
      { transform: alone, offset: 0 },
      { transform: alone, offset: word / total, easing: glide },
      { transform: centred, offset: handAt / total, easing: land },
      { ...landed, offset: 1 },
    ], { duration: total, fill: "forwards" });
    fly.onfinish = stop;
    anims.push(clock, fly);
    // A window that starts hidden may hold its animations back; the setup must still show.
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
      <p ref={sub} class="intro-sub">{SUBLINE}</p>
    </div>
  );
}

/** Thin vertical thread lines, some ending in a knot; drawn once, the compositor moves them. */
function drawField(c: HTMLCanvasElement, far: boolean): void {
  const g = c.getContext("2d");
  if (!g) return;
  const w = window.innerWidth, h = window.innerHeight + DRIFT_PX;
  c.width = w;
  c.height = h;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--text-ghost").trim();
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

/** On a skip, the welcome's own entrance jumps to its end too. */
function finishReveals(): void {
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
