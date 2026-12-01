import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PlanEntry, PlanStatus } from "../acp/types";
import type { Item } from "../state/chat";
import { Icon } from "./Icon";
import { CountUp } from "./motion";

type PlanItem = Extract<Item, { type: "plan" }>;

// The agent's to-do list, as a step on the thread: its knot and a quiet row ("To-dos  2 of 5"),
// then a card of ink with a knot per entry on a small thread of its own. Each new version of the
// list replaces the item where it stands, so the card ticks off in place: an entry that starts
// breathes blue, one that is done turns into a green check that draws itself, and an entry the
// agent adds grows in.

/**
 * The step's own knot stays quiet (the entry in progress breathes inside the card, and the
 * "Working" row below says the turn goes on); once every entry is done, its row gets the check.
 */
export function planState(entries: PlanEntry[]): "done" | "idle" {
  return entries.length && entries.every((e) => e.status === "completed") ? "done" : "idle";
}

const STATUS_LABEL: Record<PlanStatus, string> = { pending: "to do", in_progress: "in progress", completed: "done" };

export const PlanCard = memo(PlanCardImpl);

// Whether the turn runs is the turn's class (.is-live): the entry in progress breathes only then.
function PlanCardImpl({ item }: { item: PlanItem }): JSX.Element | null {
  // Entries that come after the card first drew grow in; the ones it opened with are just there.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  const { entries } = item;
  if (!entries.length) return null;
  const done = entries.filter((e) => e.status === "completed").length;
  const state = planState(entries);
  return (
    <div class={`step step-tool step-plan knot-${state}`}>
      <span class="knot" aria-hidden="true" />
      <div class="tool-row">
        <span class="tool-title">To-dos</span>
        <span class="plan-count micro" aria-hidden="true">
          <CountUp value={done} format={(n) => `${Math.round(n)} of ${entries.length}`} />
        </span>
        {state === "done" ? <span class="status-mark is-done" role="img" aria-label="All done"><Icon name="check" size={14} /></span> : null}
      </div>
      <ol class="plan" aria-label={`To-dos, ${done} of ${entries.length} done`}>
        {/* By position: a reworded entry changes in place instead of leaving and coming back. */}
        {entries.map((e, i) => <PlanRow key={i} entry={e} grow={mounted.current} />)}
      </ol>
    </div>
  );
}

function PlanRow({ entry, grow }: { entry: PlanEntry; grow: boolean }): JSX.Element {
  // Decided when the row mounts: a new row grows in; a row whose state changed afterwards plays
  // that change (the check draws), while a row that opened done just shows its check.
  const [fresh] = useState(grow);
  const [first] = useState(entry.status);
  const moved = fresh || entry.status !== first;
  return (
    <li class={`plan-entry is-${entry.status.replace("_", "-")}${fresh ? " is-new" : ""}${moved ? " is-moved" : ""}`}>
      <div class="plan-clip">
        <div class="plan-row">
          <span class="plan-node" aria-hidden="true">
            <span class="plan-box" />
            <svg class="plan-check" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor"
              stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" focusable="false">
              <path d="M3.5 8.5 6.5 11.5 12.5 4.75" pathLength={1} />
            </svg>
          </span>
          <span class="plan-text">{entry.content}</span>
          <span class="sr-only">, {STATUS_LABEL[entry.status]}</span>
        </div>
      </div>
    </li>
  );
}
