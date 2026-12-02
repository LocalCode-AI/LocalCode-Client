import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionEase, motionMs, motionOff } from "./motion";

/**
 * A segmented control whose one selection slides to the picked segment (FLIP on the Web Animations
 * API, on --spring-soft). `mark` puts something small after a segment's label, such as a state dot.
 */
export function Segments({ choices, cur, labelId, pick, labelOf, mark }: {
  choices: string[]; cur: string; labelId: string; pick: (c: string) => void; labelOf: (c: string) => string;
  mark?: (c: string) => ComponentChildren;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const last = useRef<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const on = box.current?.querySelector<HTMLElement>(".segment.is-on");
    const t = thumb.current;
    if (!t) return;
    t.hidden = !on;
    if (!on) return;
    const x = on.offsetLeft, w = on.offsetWidth;
    t.style.width = `${w}px`;
    t.style.transform = `translateX(${x}px)`;
    const was = last.current;
    last.current = { x, w };
    if (!was || was.x === x || motionOff() || typeof t.animate !== "function") return;
    t.animate(
      [{ transform: `translateX(${was.x}px) scaleX(${was.w / w})` }, { transform: `translateX(${x}px)` }],
      { duration: motionMs("--dur-2"), easing: motionEase("--spring-soft") },
    );
  }, [cur]);
  // A width change (the sidebar's edge, the window) moves the buttons: the thumb follows at once,
  // without sliding, so it never sits between two of them.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || typeof ResizeObserver !== "function") return;
    const follow = () => {
      const on = b.querySelector<HTMLElement>(".segment.is-on");
      const t = thumb.current;
      if (!on || !t) return;
      const x = on.offsetLeft, w = on.offsetWidth;
      if (last.current && last.current.x === x && last.current.w === w) return;
      t.getAnimations?.().forEach((a) => a.cancel());
      t.style.width = `${w}px`;
      t.style.transform = `translateX(${x}px)`;
      last.current = { x, w };
    };
    const ro = new ResizeObserver(follow);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  return (
    <div class="segments" role="radiogroup" aria-labelledby={labelId} ref={box}>
      <span class="segment-thumb" ref={thumb} aria-hidden="true" />
      {choices.map((c) => (
        <button
          key={c} type="button" role="radio" aria-checked={c === cur} class={`segment${c === cur ? " is-on" : ""}`}
          onClick={() => c !== cur && pick(c)}
        >
          {labelOf(c)}
          {mark?.(c)}
        </button>
      ))}
    </div>
  );
}
