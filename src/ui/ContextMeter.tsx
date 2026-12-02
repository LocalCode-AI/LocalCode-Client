import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ContextReport } from "../acp/types";
import { closeContext, contextOpen, loadContext, toggleContext } from "../state/context";
import { CountUp, useLeaving } from "./motion";

// The composer's token counter, and what it opens: what fills the context window, part by part.
// The parts sit on one bar in shades of one ink (colour here would claim a meaning they do not
// have) and are listed below it with a knot each, like the steps on the thread.

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));
const percent = (n: number) => `${Math.round(n * 100)}%`;

/** The headline share's tone: the same steps as the bar over the composer. */
const tone = (share: number) => (share >= 0.95 ? " is-full" : share >= 0.8 ? " is-high" : "");

interface Props {
  chatId: string;
  /** What the last request used and the window, once the agent reported them. */
  usage: { used: number; size: number } | null;
}

/** The counter "1.5k / 8k" as a button, and the breakdown above the dock while it is open. */
export function ContextMeter({ chatId, usage }: Props): JSX.Element | null {
  const open = contextOpen.value === chatId;
  const button = useRef<HTMLButtonElement>(null);
  const label = usage ? `${tokens(usage.used)} of ${tokens(usage.size)} tokens of context used` : "Context";
  return (
    <>
      {usage ? (
        <button
          ref={button} type="button" class="usage-label context-button micro" title={label}
          aria-label={`${label}. Show what fills it`} aria-expanded={open} aria-controls={open ? `context-${chatId}` : undefined}
          onMouseDown={(e) => e.preventDefault()} onClick={() => toggleContext(chatId)}
        >
          <CountUp value={usage.used} format={tokens} /> / {tokens(usage.size)}
        </button>
      ) : null}
      <ContextPanel chatId={chatId} open={open} used={usage?.used ?? 0} anchor={button} />
    </>
  );
}

function ContextPanel({ chatId, open, used, anchor }: { chatId: string; open: boolean; used: number; anchor: { current: HTMLElement | null } }): JSX.Element | null {
  const [report, setReport] = useState<ContextReport | string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useLeaving(open);

  // Asked each time it opens, and again when a request changed what the chat uses meanwhile.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void loadContext(chatId).then((r) => { if (alive) setReport(r); });
    return () => { alive = false; };
  }, [open, chatId, used]);

  // A click elsewhere or Escape closes it; Escape then stops nothing.
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      closeContext();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeContext();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  if (!list.shown) return null;
  return (
    <div
      ref={panel} id={`context-${chatId}`} class={`context-panel${list.leaving ? " is-leaving" : ""}`}
      role="dialog" aria-label="Context" inert={list.leaving || undefined} onAnimationEnd={list.onAnimationEnd}
    >
      {report === null ? <p class="context-note micro">Measuring…</p> : typeof report === "string" ? <p class="context-note micro">{report}</p> : <Breakdown r={report} />}
    </div>
  );
}

function Breakdown({ r }: { r: ContextReport }): JSX.Element {
  const share = r.limit ? Math.min(1, r.total / r.limit) : null;
  const scale = r.limit ?? Math.max(1, r.total);
  const parts = r.parts.filter((p) => p.tokens > 0);
  return (
    <>
      <div class="context-head">
        <span class="context-title">Context</span>
        <span class="context-sum micro">
          {r.limit ? `~${tokens(r.total)} of ${tokens(r.limit)} tokens` : `~${tokens(r.total)} tokens`}
          {share !== null ? <span class={`context-share${tone(share)}`}>{percent(share)}</span> : null}
        </span>
      </div>
      <div class="context-bar" aria-hidden="true">
        {parts.map((p, i) => (
          <span
            key={p.id} class="context-seg" data-part={p.id}
            style={{ "--i": i, width: `${Math.max(0.6, Math.min(100, (p.tokens / scale) * 100))}%` }}
          />
        ))}
      </div>
      <ul class="context-parts">
        {r.parts.map((p, i) => (
          <li key={p.id} class={`context-part${p.tokens === 0 ? " is-empty" : ""}`} style={{ "--i": i }}>
            <span class="context-knot" data-part={p.id} aria-hidden="true" />
            <span class="context-label">{p.label}</span>
            <span class="context-detail">{p.detail}</span>
            <span class="context-tokens micro">{tokens(p.tokens)}</span>
          </li>
        ))}
        {r.limit ? (
          <li class="context-part is-free" style={{ "--i": r.parts.length }}>
            <span class="context-knot" data-part="free" aria-hidden="true" />
            <span class="context-label">Free</span>
            <span class="context-detail" />
            <span class="context-tokens micro">{tokens(Math.max(0, r.limit - r.total))}</span>
          </li>
        ) : null}
      </ul>
      <p class="context-note micro">
        {r.lastRequest > 0 ? `Last request ${tokens(r.lastRequest)} tokens, as the model server counted them. ` : ""}
        Parts estimated at about 4 characters a token.
      </p>
    </>
  );
}
