import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { loadRing, ring, type Span } from "../state/usageRing";
import { useLeaving } from "./motion";

// A small ring by the composer: today's tokens against your usual day, as the ring in Claude's apps
// shows a limit. A click opens a card with today, the last 7 days and the last 30 days.

const R = 6.25;
const LEN = 2 * Math.PI * R;

export const compactTokens = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);

export function UsageRing({ openUsage }: { openUsage: () => void }): JSX.Element | null {
  const v = ring.value;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const card = useLeaving(open);
  useEffect(() => { if (!ring.peek()) void loadRing(); }, []);
  useEffect(() => {
    if (!open) return;
    void loadRing();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  }, [open]);
  if (!v) return null;
  const fill = Math.min(1, v.fill);
  const over = v.fill > 1;
  const label = v.usual
    ? `Today ${compactTokens(v.today.out)} tokens written, ${Math.round(v.fill * 100)}% of your usual day`
    : `Today ${compactTokens(v.today.out)} tokens written`;
  return (
    <span class="ring-box" ref={box}>
      <button type="button" class={`ring-button${over ? " is-over" : ""}`} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle class="ring-track" cx="8" cy="8" r={R} />
          <circle class="ring-fill" cx="8" cy="8" r={R} stroke-dasharray={`${LEN}`} stroke-dashoffset={`${LEN * (1 - fill)}`} />
        </svg>
      </button>
      {card.shown ? (
        <div class={`ring-card${card.leaving ? " is-leaving" : ""}`} role="dialog" aria-label="What LocalCode used" onAnimationEnd={card.onAnimationEnd}>
          <div class="micro ring-title">WHAT LOCALCODE USED</div>
          <RingRow name="Today" s={v.today} usual={v.usual} />
          <RingRow name="Last 7 days" s={v.week} />
          <RingRow name="Last 30 days" s={v.month} />
          <p class="ring-note">
            {v.usual ? `Your usual day: ${compactTokens(v.usual)} tokens written. ` : ""}
            Counted on this computer only; your model has no limit.
          </p>
          <button type="button" class="text-button ring-more" onClick={() => { setOpen(false); openUsage(); }}>Open Usage</button>
        </div>
      ) : null}
    </span>
  );
}

function RingRow({ name, s, usual }: { name: string; s: Span; usual?: number }): JSX.Element {
  const part = usual ? Math.min(1, s.out / usual) : null;
  return (
    <div class="ring-row">
      <div class="ring-row-head">
        <span>{name}</span>
        <span class="ring-num">{compactTokens(s.out)} written{s.in !== null ? ` · ${compactTokens(s.in)} read` : ""}</span>
      </div>
      {part !== null ? <div class="ring-bar" aria-hidden="true"><span style={{ transform: `scaleX(${part})` }} /></div> : null}
      <div class="ring-sub">{s.turns} turn{s.turns === 1 ? "" : "s"}</div>
    </div>
  );
}
