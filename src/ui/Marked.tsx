import type { JSX } from "preact";

/** A line with the ranges in `marks` lit up as <mark> (what a search found in it). */
export function Marked({ text, marks, class: cls }: { text: string; marks: ReadonlyArray<readonly [number, number]>; class?: string }): JSX.Element {
  const parts: Array<string | JSX.Element> = [];
  let at = 0;
  for (const [s, e] of marks) {
    if (s < at || e <= s || e > text.length) continue;
    if (s > at) parts.push(text.slice(at, s));
    parts.push(<mark key={s} class="found-mark">{text.slice(s, e)}</mark>);
    at = e;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <span class={cls}>{parts}</span>;
}

/**
 * The line from a little before its first mark, "…" where it was cut, for a narrow place where the
 * mark would otherwise fall out of view. Cuts at a space, never inside a word.
 */
export function around(text: string, marks: ReadonlyArray<readonly [number, number]>, lead: number): { text: string; marks: Array<[number, number]> } {
  const first = marks[0]?.[0] ?? 0;
  if (first <= lead + 1) return { text, marks: marks.map(([s, e]) => [s, e]) };
  let cut = text.indexOf(" ", first - lead);
  if (cut < 0 || cut >= first) cut = first - lead;
  // Position p after the cut is at 1 + (p - cut - 1) = p - cut in the shorter line.
  return { text: "…" + text.slice(cut + 1), marks: marks.filter(([s]) => s > cut).map(([s, e]) => [s - cut, e - cut]) };
}
