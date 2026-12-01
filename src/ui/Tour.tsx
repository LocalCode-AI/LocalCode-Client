import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { shortcutOf } from "../keys";
import { booted, page } from "../state/app";
import { closeTour, openTour, pauseTour, tourAsked, tourMayOpen, tourOpen, tourStep, tourWanted } from "../state/tour";
import { justUpdated, leaving as farewell, updateDialog } from "../state/update";
import { paletteOpen, sidebarOpen } from "../state/ui";
import { introShowing } from "./Intro";
import { motionEase, motionMs, motionOff, Roll, useLeaving } from "./motion";
import {
  closedHole, FEATHER, holeAround, placeCard, RADIUS, RING_PIECES, ringTransforms, shadeTransforms, SHADE_PIECES,
  splitScrim, TOUR_DIM_MIN, TOUR_STEPS, type Box, type Size,
} from "./tourSteps";

// The first-start tour: the app dims, a light rests on one part of it, and a small card of ink
// beside it says what that part is for. Between steps the light glides to the next part on the
// spring while the card cross-fades. The dim is made of pieces that only ever move by transform
// (no blur, no mask repainted per frame), so the compositor carries the whole glide.

const LAST = TOUR_STEPS.length - 1;
// Between the knots of the card's thread, in px.
const KNOT_STEP = 14;
const FOCUSABLE = "button:not([disabled])";

/** The tour, once it is asked for and the way is free; also its fade on the way out. */
export function Tour(): JSX.Element | null {
  useTourStart();
  const layer = useLeaving(tourOpen.value ? true : null);
  if (!layer.shown) return null;
  return <TourLayer leaving={layer.leaving} onAnimationEnd={layer.onAnimationEnd} />;
}

/**
 * Starts the tour when nothing else holds the window: after the intro and the first connection
 * (so the onboarding has come in), never over Settings, the palette or an update's moments. On the
 * first start the window settles for a moment first; on request it comes straight away.
 */
function useTourStart(): void {
  const wanted = tourWanted.value, open = tourOpen.value, asked = tourAsked.value;
  const update = updateDialog.value || justUpdated.value !== null || farewell.value !== null;
  const free = tourMayOpen({
    intro: introShowing.value,
    booting: !booted.value && !asked,
    settings: page.value === "settings",
    palette: paletteOpen.value,
    update,
  });
  // An update announced while the tour is open: the tour steps aside and comes back where it was.
  useEffect(() => { if (open && update) pauseTour(); }, [open, update]);
  useEffect(() => {
    if (!wanted || open || !free) return;
    const t = setTimeout(() => {
      // Most steps point into the sidebar.
      sidebarOpen.value = true;
      openTour();
    }, motionMs(asked ? "--dur-2" : "--dur-5"));
    return () => clearTimeout(t);
  }, [wanted, open, free, asked]);
}

const win = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

/** Where a step's light goes; null for a step without a place on screen (it stays closed under the card). */
function holeOf(step: number): Box | null {
  const sel = TOUR_STEPS[step]?.target;
  const el = sel ? document.querySelector<HTMLElement>(sel) : null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return holeAround({ left: r.left, top: r.top, width: r.width, height: r.height }, win());
}

/** Moves a piece to `to`: from where it is seen right now (a glide may be running), or at once. */
function moveTo(el: HTMLElement, prop: "transform" | "opacity", to: string, glide: boolean): void {
  const from = glide ? getComputedStyle(el)[prop] : "";
  for (const a of el.getAnimations?.() ?? []) a.cancel();
  el.style[prop] = to;
  if (!glide || !from || from === to || typeof el.animate !== "function") return;
  el.animate([{ [prop]: from }, { [prop]: to }], { duration: motionMs("--dur-3"), easing: motionEase("--spring") });
}

function TourLayer({ leaving, onAnimationEnd }: { leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void }): JSX.Element {
  const step = tourStep.value;
  // The card on screen; it follows `step` once the old one has gone.
  const [shown, setShown] = useState(step);
  const [out, setOut] = useState(false);
  const way = useRef(1);
  const knotFrom = useRef<number | null>(null);
  const pieces = useRef(new Map<string, HTMLElement>());
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const gone = useRef(leaving);
  gone.current = leaving;
  const before = useRef<Element | null>(document.activeElement);
  const [scrim] = useState(() => splitScrim(getComputedStyle(document.documentElement).getPropertyValue("--scrim")));

  const go = (to: number) => {
    if (to < 0 || to > LAST || gone.current) return;
    way.current = to > tourStep.value ? 1 : -1;
    tourStep.value = to;
  };
  const next = () => (tourStep.value >= LAST ? closeTour() : go(tourStep.value + 1));
  const back = () => go(tourStep.value - 1);

  /** The light for a step: open on its place, or closed in the middle under the card. */
  const frame = (at: number, glide: boolean) => {
    const hole = holeOf(at);
    const box = hole ?? closedHole(win());
    const shade = shadeTransforms(box, win());
    for (const p of SHADE_PIECES) {
      const el = pieces.current.get(p);
      if (el) moveTo(el, "transform", shade[p], glide);
    }
    const lines = ringTransforms(box);
    for (const p of RING_PIECES) {
      const el = pieces.current.get(p);
      if (el) moveTo(el, "transform", lines[p], glide);
    }
    const plug = pieces.current.get("plug");
    if (plug) moveTo(plug, "opacity", hole ? "0" : "1", glide);
    if (ring.current) moveTo(ring.current, "opacity", hole ? "1" : "0", glide);
  };

  /** The card beside the light of the step it shows, inside the window. */
  const place = () => {
    const el = card.current;
    if (!el) return;
    const at = placeCard(holeOf(shown), { width: el.offsetWidth, height: el.offsetHeight }, win());
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
  };

  // The light glides on every step; the first one, and any after a resize, is placed at once.
  useLayoutEffect(() => {
    frame(step, placed.current && !motionOff());
    placed.current = true;
  }, [step]);

  // The card: the old one leaves, then the new one comes in beside its light.
  useEffect(() => {
    if (step === shown || out) return;
    if (motionOff()) { knotFrom.current = shown; setShown(step); }
    else setOut(true);
  }, [step, shown, out]);
  const onCardEnd = (e: AnimationEvent) => {
    if (e.target !== e.currentTarget || !out) return;
    knotFrom.current = shown;
    setOut(false);
    setShown(tourStep.peek());
  };
  useLayoutEffect(place, [shown]);
  // Each card takes the focus on its main button.
  useEffect(() => { card.current?.querySelector<HTMLElement>(".tour-next")?.focus(); }, [shown]);

  useEffect(() => {
    const resize = () => { frame(tourStep.peek(), false); place(); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  });

  // Keys: arrows and Enter step through, Escape skips; the app's own shortcuts wait. Capture, so
  // nothing behind (the Escape that stops a task) hears them.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (gone.current || e.isComposing) return;
      const t = e.target instanceof Element ? e.target : null;
      const own = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (shortcutOf(e)) own();
      else if (e.key === "Escape") { own(); closeTour(); }
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") { own(); if (tourStep.value < LAST) next(); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { own(); back(); }
      // A focused button presses itself on Enter.
      else if (e.key === "Enter" && !t?.closest("button")) { own(); next(); }
      else if (e.key === "Tab") {
        const all = [...(card.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        if (!all.length) return;
        own();
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
      }
    };
    // Focus that wanders out (a click on the dim) comes back to the card.
    const refocus = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (gone.current || !t || card.current?.contains(t) || t.closest(".win-controls")) return;
      card.current?.querySelector<HTMLElement>(".tour-next")?.focus();
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("focusin", refocus);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("focusin", refocus);
    };
  }, []);

  // On the way out the focus goes back where it was.
  useEffect(() => {
    if (!leaving) return;
    const el = before.current as HTMLElement | null;
    before.current = null;
    if (el?.isConnected && !el.closest(".tour")) el.focus();
  }, [leaving]);

  const def = TOUR_STEPS[shown];
  const first = shown === 0, last = shown === LAST;
  const style = { "--tour-r": `${RADIUS}px`, "--tour-f": `${FEATHER}px` };
  const refs = useRef<Record<string, (el: HTMLElement | null) => void>>({});
  const keep = (name: string) => (refs.current[name] ??= (el) => { if (el) pieces.current.set(name, el); else pieces.current.delete(name); });

  return (
    <div class={`tour${leaving ? " is-leaving" : ""}`} style={style} inert={leaving || undefined} onAnimationEnd={onAnimationEnd}>
      {/* Takes the clicks meant for the app behind, and keeps the focus where it is. */}
      <div class="tour-catch" aria-hidden="true" onPointerDown={(e) => e.preventDefault()} />
      <div class="tour-shade" aria-hidden="true" style={{ "--tour-shade": scrim.colour, opacity: Math.max(scrim.alpha, TOUR_DIM_MIN) }}>
        {SHADE_PIECES.map((p) => <span key={p} ref={keep(p)} class={`tour-piece tour-${p}`} />)}
      </div>
      <div class="tour-ring" ref={ring} aria-hidden="true">
        {RING_PIECES.map((p) => <span key={p} ref={keep(p)} class={`tour-piece tour-${p}`} />)}
      </div>
      <div
        key={shown} ref={card} class={`tour-card${knotFrom.current === null ? " is-first" : ""}${first ? " is-welcome" : ""}${out ? " is-out" : ""}`}
        role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
        style={{ "--tour-way": way.current }} onAnimationEnd={onCardEnd}
      >
        <div class="tour-head">
          <Knots at={shown} from={knotFrom.current} />
          <span class="tour-count micro">{`${shown + 1} of ${TOUR_STEPS.length}`}</span>
        </div>
        <h2 id="tour-title" class="tour-title">
          {first ? <><span class="tw">Welcome</span> <span class="tw">to</span> <em class="tw">LocalCode</em></> : def.title}
        </h2>
        <p id="tour-body" class="tour-body">{def.body}</p>
        {def.keys ? (
          <dl class="tour-keys">
            {def.keys.map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}
          </dl>
        ) : null}
        {def.sample === "permission" ? <PermissionSample /> : null}
        <div class="tour-actions">
          {first ? <button type="button" class="button-quiet" onClick={closeTour}>Skip</button>
            : !last ? <button type="button" class="text-button tour-skip" onClick={closeTour}>Skip tour</button> : null}
          <span class="tour-spacer" />
          {!first ? <button type="button" class="button-quiet" onClick={back}>Back</button> : null}
          <button type="button" class="button-primary tour-next" onClick={next}>
            <Roll>{first ? "Take the tour" : last ? "Done" : "Next"}</Roll><kbd>Enter</kbd>
          </button>
        </div>
      </div>
      <p class="sr-only" role="status" aria-live="polite">{`Step ${shown + 1} of ${TOUR_STEPS.length}: ${def.title}`}</p>
    </div>
  );
}

/** The card's thread: a knot per step, filled behind, hollow ahead; the blue one glides to where you are. */
function Knots({ at, from }: { at: number; from: number | null }): JSX.Element {
  const here = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = here.current;
    if (!el || from === null || from === at || motionOff() || typeof el.animate !== "function") return;
    el.animate(
      [{ transform: `translateX(${from * KNOT_STEP}px)` }, { transform: `translateX(${at * KNOT_STEP}px)` }],
      { duration: motionMs("--dur-3"), easing: motionEase("--spring-soft") },
    );
  }, []);
  return (
    <div class="tour-knots" aria-hidden="true" style={{ width: `${LAST * KNOT_STEP + 7}px` }}>
      {TOUR_STEPS.map((s, i) => (
        <span key={s.id} class={`tour-knot${i < at ? " is-done" : ""}`} style={{ transform: `translateX(${i * KNOT_STEP}px)` }} />
      ))}
      <span ref={here} class="tour-knot-here" style={{ transform: `translateX(${at * KNOT_STEP}px)` }} />
    </div>
  );
}

/** A permission card as a picture: what one looks like, without asking anything. */
function PermissionSample(): JSX.Element {
  return (
    <div class="tour-sample" aria-hidden="true">
      <svg class="permission-edge" focusable="false"><rect width="100%" height="100%" rx={9} pathLength={1} /></svg>
      <p class="tour-sample-title">Edit src/app.ts</p>
      <p class="tour-sample-reason">Adds the missing check before saving.</p>
      <div class="tour-sample-actions">
        <span class="tour-sample-button is-allow">Allow <kbd>Enter</kbd></span>
        <span class="tour-sample-button">Deny <kbd>Esc</kbd></span>
      </div>
    </div>
  );
}
