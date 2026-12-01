import type { JSX } from "preact";
import { useMemo } from "preact/hooks";

export type DiffLine =
  | { kind: "same"; text: string; old: number; new: number }
  | { kind: "del"; text: string; old: number }
  | { kind: "add"; text: string; new: number }
  | { kind: "gap"; count: number };

const CONTEXT = 3;
// Above this many cells the LCS table costs more than it is worth; show a plain replace.
const LCS_LIMIT = 1_000_000;
const MAX_ROWS = 1500;

const split = (s: string): string[] => {
  if (!s) return [];
  const lines = s.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};

type Op = { kind: "same" | "del" | "add"; text: string };

function middleOps(a: string[], b: string[]): Op[] {
  const n = a.length, m = b.length;
  if (n * m > LCS_LIMIT) return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  // lcs[i][j] = length of the LCS of a[i:] and b[j:], one flat array.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ kind: "same", text: a[i] }); i++; j++; }
    // Removals first, so a changed line reads as - then +.
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) ops.push({ kind: "del", text: a[i++] });
    else ops.push({ kind: "add", text: b[j++] });
  }
  while (i < n) ops.push({ kind: "del", text: a[i++] });
  while (j < m) ops.push({ kind: "add", text: b[j++] });
  return ops;
}

/** Line diff with numbers; unchanged runs longer than the context fold into gaps. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = split(oldText), b = split(newText);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const ops: Op[] = [
    ...a.slice(0, pre).map((text) => ({ kind: "same" as const, text })),
    ...middleOps(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf)),
    ...a.slice(a.length - suf).map((text) => ({ kind: "same" as const, text })),
  ];

  const numbered: Exclude<DiffLine, { kind: "gap" }>[] = [];
  let o = 1, nn = 1;
  for (const op of ops) {
    if (op.kind === "same") numbered.push({ kind: "same", text: op.text, old: o++, new: nn++ });
    else if (op.kind === "del") numbered.push({ kind: "del", text: op.text, old: o++ });
    else numbered.push({ kind: "add", text: op.text, new: nn++ });
  }

  const out: DiffLine[] = [];
  let k = 0;
  while (k < numbered.length) {
    if (numbered[k].kind !== "same") { out.push(numbered[k++]); continue; }
    let end = k;
    while (end < numbered.length && numbered[end].kind === "same") end++;
    const run = numbered.slice(k, end);
    const head = k === 0 ? 0 : CONTEXT;
    const tail = end === numbered.length ? 0 : CONTEXT;
    if (run.length > head + tail) {
      out.push(...run.slice(0, head), { kind: "gap", count: run.length - head - tail }, ...run.slice(run.length - tail));
    } else {
      out.push(...run);
    }
    k = end;
  }
  return out;
}

const SIGN = { same: " ", del: "-", add: "+" } as const;

export function Diff({ oldText, newText }: { oldText: string; newText: string }): JSX.Element {
  const lines = useMemo(() => diffLines(oldText, newText), [oldText, newText]);
  const shown = lines.slice(0, MAX_ROWS);
  return (
    <div class="diff" role="table" aria-label="Changes">
      {shown.map((l, i) =>
        l.kind === "gap" ? (
          <div key={i} class="diff-gap" role="row">{l.count === 1 ? "1 unchanged line" : `${l.count} unchanged lines`}</div>
        ) : (
          <div key={i} class={`diff-line diff-${l.kind}`} role="row">
            <span class="diff-num">{l.kind !== "add" ? l.old : ""}</span>
            <span class="diff-num">{l.kind !== "del" ? l.new : ""}</span>
            <span class="diff-sign">{SIGN[l.kind]}</span>
            <span class="diff-text">{l.text}</span>
          </div>
        ),
      )}
      {lines.length > MAX_ROWS ? <div class="diff-gap">{lines.length - MAX_ROWS} more lines not shown</div> : null}
    </div>
  );
}
