import type { JSX } from "preact";
import type { Hunk } from "../acp/types";

// The permission card's diff when LocalCode asks about a change in several hunks. Each hunk hangs
// off a knot at the well's edge, like a step off the thread: filled while it is taken, hollow when
// it is left out (and its lines step back, struck through). A click on the knot flips it.

export type HunkRow =
  | { kind: "same" | "del" | "add"; text: string; old?: number; new?: number }
  | { kind: "gap"; count: number };

const SIGN = { same: " ", del: "-", add: "+" } as const;
const clean = (s: string) => s.replace(/\r$/, "");

/** Where a hunk sits, for its knot's label: "lines 8 to 9". */
export function hunkWhere(h: Hunk): string {
  const n = Math.max(h.oldLines.length, 1);
  return n > 1 ? `lines ${h.oldStart} to ${h.oldStart + n - 1}` : `line ${h.oldStart}`;
}

/** The rows of one hunk: context, removals first, additions, context. */
export function hunkRows(h: Hunk): Exclude<HunkRow, { kind: "gap" }>[] {
  const rows: Exclude<HunkRow, { kind: "gap" }>[] = [];
  h.before.forEach((text, k) => rows.push({
    kind: "same", text: clean(text), old: h.oldStart - h.before.length + k, new: h.newStart - h.before.length + k,
  }));
  h.oldLines.forEach((text, k) => rows.push({ kind: "del", text: clean(text), old: h.oldStart + k }));
  h.newLines.forEach((text, k) => rows.push({ kind: "add", text: clean(text), new: h.newStart + k }));
  h.after.forEach((text, k) => rows.push({
    kind: "same", text: clean(text), old: h.oldStart + h.oldLines.length + k, new: h.newStart + h.newLines.length + k,
  }));
  return rows;
}

/** Unchanged lines between two hunks that neither shows. */
export function gapBetween(prev: Hunk, next: Hunk): number {
  const shownTo = prev.oldStart + prev.oldLines.length + prev.after.length;
  return Math.max(0, next.oldStart - next.before.length - shownTo);
}

interface Props {
  hunks: Hunk[];
  /** Taken (true) or left out, per hunk. */
  taken: boolean[];
  onToggle(index: number): void;
  /** Answered: the knots no longer flip. */
  locked?: boolean;
}

export function HunkDiff({ hunks, taken, onToggle, locked }: Props): JSX.Element {
  return (
    <div class="diff hunk-diff" role="table" aria-label="Changes">
      {hunks.map((h, i) => {
        const on = taken[i] !== false;
        const gap = i > 0 ? gapBetween(hunks[i - 1], h) : 0;
        const rows = hunkRows(h);
        return (
          <div key={i} class="hunk-block">
            {gap > 0 ? <div class="diff-gap" role="row">{gap === 1 ? "1 unchanged line" : `${gap} unchanged lines`}</div> : null}
            <div
              class={`diff-hunk${on ? "" : " is-off"}`} role="rowgroup"
              style={{ "--at": h.before.length, "--rows": Math.max(1, h.oldLines.length + h.newLines.length) }}
            >
              <button
                type="button" class="hunk-toggle" role="switch" aria-checked={on} disabled={locked}
                aria-label={`Change ${i + 1} of ${hunks.length}, ${hunkWhere(h)}`}
                title={on ? "Leave this change out" : "Take this change"}
                onClick={() => onToggle(i)}
              >
                <span class="hunk-knot" aria-hidden="true" />
              </button>
              {rows.map((r, k) => (
                <div key={k} class={`diff-line diff-${r.kind}`} role="row">
                  <span class="diff-num">{r.old ?? ""}</span>
                  <span class="diff-num">{r.new ?? ""}</span>
                  <span class="diff-sign">{SIGN[r.kind]}</span>
                  <span class="diff-text">{r.text}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
