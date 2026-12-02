import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { snowing } from "../state/theme";
import { motionOff } from "./motion";
import { flakeCount, makeWorld, PILE_STEP, setLedge, shake, step, whirl, type World } from "./snowfall";

// The Winter theme's snow (simulation in snowfall.ts), and that of your own themes with snowfall on:
// one canvas over the app that never takes a click. It runs only with snowfall on and motion
// allowed, pauses while the window is hidden, and draws at half the rate and with half the flakes
// where the CPU draws everything.

/** How often the message box is looked up again (it moves with the window and the sidebar). */
const LEDGE_MS = 400;

export function Snow(): JSX.Element | null {
  if (!snowing.value) return null;
  return <SnowCanvas />;
}

function SnowCanvas(): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const software = () => document.documentElement.classList.contains("render-software");
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let world: World = makeWorld(1, 1, 0);
    const size = () => {
      const w = window.innerWidth, h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      const old = world;
      world = makeWorld(w, h, flakeCount(w, h, software()));
      world.pile = old.pile;
      findLedge();
    };
    const findLedge = () => {
      const box = document.querySelector<HTMLElement>(".composer");
      const r = box?.getBoundingClientRect();
      // Hidden behind a dialog or not there: nothing to settle on.
      setLedge(world, r && r.width > 0 && !document.querySelector(".settings-dialog") ? { x: r.left + 10, y: r.top, w: r.width - 20 } : null);
    };
    size();

    let cleared = false;
    let last = 0, lastPointer: { x: number; y: number; at: number } | null = null, frame = 0, raf = 0;
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const p = lastPointer;
      const dt = p ? Math.max(8, now - p.at) / 1000 : 1;
      world.pointer = { x: e.clientX, y: e.clientY, vx: p ? (e.clientX - p.x) / dt : 0, vy: p ? (e.clientY - p.y) / dt : 0 };
      lastPointer = { x: e.clientX, y: e.clientY, at: now };
    };
    const onLeave = () => { world.pointer = null; lastPointer = null; };
    const onDown = (e: PointerEvent) => whirl(world, e.clientX, e.clientY);
    // Typing in the message box shakes some snow off it; sending (Enter, the send button) blows it away.
    const onKey = (e: KeyboardEvent) => {
      if (!(e.target as Element | null)?.closest?.(".composer")) return;
      shake(world, e.key === "Enter" && !e.shiftKey ? 1 : 0.18);
    };
    const onClick = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.(".send-button")) shake(world, 1); };

    const draw = () => {
      const { w, h } = world;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const rgb = getComputedStyle(document.documentElement).getPropertyValue("--snow").trim() || "240 246 255";
      for (const f of world.flakes) {
        const fade = f.life !== undefined ? Math.min(1, f.life / 0.6) : 1;
        g.fillStyle = `rgb(${rgb} / ${(f.alpha * fade).toFixed(3)})`;
        g.beginPath();
        g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        g.fill();
      }
      const { ledge, pile } = world;
      if (ledge && pile.some((x) => x > 0.3)) {
        // The snow on the box: a soft mound along its top edge.
        g.fillStyle = `rgb(${rgb} / .92)`;
        g.beginPath();
        g.moveTo(ledge.x, ledge.y + 1);
        pile.forEach((hgt, i) => g.lineTo(ledge.x + i * PILE_STEP + PILE_STEP / 2, ledge.y + 1 - hgt));
        g.lineTo(ledge.x + pile.length * PILE_STEP, ledge.y + 1);
        g.closePath();
        g.fill();
      }
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden || motionOff()) {
        last = now;
        // Animations turned off while it snowed: take the last frame away instead of freezing it.
        if (motionOff() && !cleared) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); cleared = true; }
        return;
      }
      cleared = false;
      // Every second frame where the CPU draws everything.
      if (software() && (frame++ & 1)) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
      last = now;
      step(world, dt, now / 1000);
      draw();
    };
    raf = requestAnimationFrame(tick);
    const ledgeTimer = setInterval(findLedge, LEDGE_MS);
    window.addEventListener("resize", size);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("click", onClick, true);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(ledgeTimer);
      window.removeEventListener("resize", size);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick, true);
    };
  }, []);
  return <canvas ref={ref} class="snow" aria-hidden="true" />;
}
