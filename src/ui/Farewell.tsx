import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { farewellDone, hostFarewell, leaving } from "../state/update";
import { motionEase, motionMs, motionOff, motionPx, useLeaving } from "./motion";

// The restart into an update: the intro played backwards, briefly. The name lifts off the
// sidebar and comes to the middle while the app fades under the window's ground; then the letters
// leave from the last, the L stays with a line under it, and the window keeps that frame until the
// new version takes over (src-tauri keeps it on screen through the install). The next start draws
// the same L again, as "Updated to".

const WORD = "LocalCode";
// As in Intro.tsx: the lockup is the sidebar brand drawn three times as large.
const SCALE = 3;
const SUB_GAP = 18;

/** Always mounted: lets a restart wait for the farewell, and shows it while one is under way. */
export function Farewell(): JSX.Element | null {
  useEffect(hostFarewell, []);
  const { shown, leaving: going, onAnimationEnd } = useLeaving(leaving.value);
  if (!shown) return null;
  return <Scene version={shown} going={going} onAnimationEnd={onAnimationEnd} />;
}

function Scene({ version, going, onAnimationEnd }: { version: string; going: boolean; onAnimationEnd: (e: AnimationEvent) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const brand = useRef<HTMLSpanElement>(null);
  const mark = useRef<SVGSVGElement>(null);
  const sub = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = box.current!, lockup = brand.current!, line = sub.current!;
    const root = document.documentElement;
    const W = window.innerWidth, H = window.innerHeight;
    const b = lockup.getBoundingClientRect();
    const m = mark.current!.getBoundingClientRect();
    const markMid = m.left + m.width / 2 - b.left;
    const top = (H - b.height * SCALE) / 2;
    line.style.top = `${top + b.height * SCALE + SUB_GAP}px`;
    const alone = `translate(${W / 2 - markMid * SCALE}px, ${top}px) scale(${SCALE})`;
    const centred = `translate(${(W - b.width * SCALE) / 2}px, ${top}px) scale(${SCALE})`;
    const letters = [...lockup.querySelectorAll<HTMLElement>(".farewell-letter")];
    const end = () => {
      lockup.style.transform = alone;
      for (const l of letters) l.style.opacity = "0";
      farewellDone();
    };
    if (motionOff() || typeof lockup.animate !== "function") { end(); return; }

    // It lifts off the sidebar's brand, which steps aside meanwhile.
    const from = document.querySelector(".sidebar .brand")?.getBoundingClientRect();
    root.classList.add("farewell-lift");
    const fly = motionMs("--intro-fly"), word = motionMs("--intro-word"), stagger = motionMs("--intro-stagger");
    const out = motionMs("--dur-out-2"), settle = motionMs("--dur-3");
    // The letters go from the last one, as the intro brought them from the first.
    const leaveAt = fly;
    const lastOut = leaveAt + (letters.length - 1) * stagger + out;
    const total = Math.max(lastOut, leaveAt + settle);
    const anims: Animation[] = [];
    anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: settle, easing: motionEase("--ease-out"), fill: "both" }));
    anims.push(lockup.animate([
      { ...(from ? { transform: `translate(${from.left}px, ${from.top}px)` } : { transform: centred, opacity: 0 }), easing: motionEase("--ease-in-out") },
      { transform: centred, opacity: 1, offset: fly / total, easing: motionEase("--spring") },
      { transform: alone, opacity: 1 },
    ], { duration: total, fill: "forwards" }));
    letters.forEach((l, i) => {
      anims.push(l.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(2px)" }], {
        duration: out, delay: leaveAt + (letters.length - 1 - i) * stagger, easing: motionEase("--ease-in"), fill: "forwards",
      }));
    });
    anims.push(line.animate([{ opacity: 0, transform: `translateY(${motionPx("--rise-3")}px)` }, { opacity: 1, transform: "none" }], {
      duration: settle, delay: word, easing: motionEase("--ease-out"), fill: "backwards",
    }));
    let done = false;
    const finish = () => { if (!done) { done = true; farewellDone(); } };
    void Promise.all(anims.map((a) => a.finished)).then(finish, finish);
    return () => {
      root.classList.remove("farewell-lift");
      for (const a of anims) a.cancel();
      finish();
    };
  }, []);

  const letters = [...WORD];
  return (
    <div ref={box} class={`farewell${going ? " is-leaving" : ""}`} role="status" aria-live="polite" onAnimationEnd={onAnimationEnd}>
      <span ref={brand} class="brand farewell-brand" aria-hidden="true">
        <svg ref={mark} class="logo-mark" width={18} height={18} viewBox="0 0 22 22" fill="currentColor" focusable="false">
          <rect x="5" y="2" width="2" height="18" />
          <rect x="5" y="18" width="11" height="2" />
        </svg>
        <span>{letters.map((ch, i) => <span key={i} class="farewell-letter">{ch}</span>)}</span>
      </span>
      <p ref={sub} class="farewell-sub">{`Updating to ${version}`}</p>
    </div>
  );
}
