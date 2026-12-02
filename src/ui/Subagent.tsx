import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useState } from "preact/hooks";
import type { Item } from "../state/chat";
import { Icon } from "./Icon";
import { Collapse } from "./motion";
import { ToolRow, ToolTitle, knotState } from "./ToolRow";

type ToolItem = Extract<Item, { type: "tool" }>;

// A subagent (LocalCode's task tool) on the thread: its task call is a knot like any step, and its
// own steps hang below it on a small thread of their own, indented, each a knot that runs, waits
// and finishes like the agent's. While it works the branch is open; once it is done the branch
// folds back into its row and the report it gave the agent shows instead. The row opens it again.

/** Lines of the report shown under a finished branch; the rest opens with the row. */
export const REPORT_LINES = 3;

/**
 * The steps of a turn, with each subagent's own steps taken out and put under their task call
 * (by `parent`). A step whose task call is not in the turn stays where it is.
 */
export function splitSubagentSteps(steps: Item[]): { top: Item[]; children: Map<string, ToolItem[]> } {
  const tasks = new Set(steps.filter((s) => s.type === "tool" && s.subagent && !s.parent).map((s) => s.id));
  const children = new Map<string, ToolItem[]>();
  const top: Item[] = [];
  for (const s of steps) {
    if (s.type === "tool" && s.parent && tasks.has(s.parent)) {
      const list = children.get(s.parent);
      if (list) list.push(s); else children.set(s.parent, [s]);
    } else top.push(s);
  }
  return { top, children };
}

const stepCount = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

/** The report's first lines, for the folded branch. */
function reportPreview(output: string): string {
  return output.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, REPORT_LINES).join("\n");
}

export const SubagentRow = memo(SubagentRowImpl);

function SubagentRowImpl({ item, steps, waitingFor }: { item: ToolItem; steps: ToolItem[]; waitingFor: string | undefined }): JSX.Element {
  const waiting = waitingFor === item.id;
  const childWaits = steps.some((s) => s.id === waitingFor);
  const state = knotState(item, waiting);
  const working = state === "running";
  // Open while it works (or one of its steps asks); folded once it is done, unless you open it.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = childWaits || (chosen ?? working);
  const branchId = `subagent-${item.id}`;
  const report = state === "done" ? reportPreview(item.output) : "";
  const name = item.subagent ?? "subagent";

  return (
    <div class={`step step-tool step-subagent knot-${state}${open ? " is-open" : ""}`}>
      <span class="knot" aria-hidden="true" />
      <button
        type="button" class="tool-row" aria-expanded={open} aria-controls={branchId}
        aria-label={`Subagent ${name}: ${item.title}, ${stepCount(steps.length)}`}
        onClick={() => setChosen(!open)}
      >
        <span class="subagent-chevron" aria-hidden="true"><Icon name="chevron-right" size={14} /></span>
        <ToolTitle item={item} />
        <span class="subagent-count micro" aria-hidden="true">{stepCount(steps.length)}</span>
        {state === "done" ? <span class="status-mark is-done" role="img" aria-label="Done"><Icon name="check" size={14} /></span> : null}
        {state === "failed" ? <span class="status-mark is-failed" role="img" aria-label="Failed"><Icon name="x" size={14} /></span> : null}
        {state === "cancelled" ? <span class="status-mark is-cancelled" role="img" aria-label="Stopped"><Icon name="x" size={14} /></span> : null}
      </button>
      <Collapse open={open} fade id={branchId}>
        <div class="thread subagent-thread ends-on-knot" role="group" aria-label={`Steps of the ${name} subagent`}>
          {steps.length
            ? steps.map((s) => <ToolRow key={s.id} item={s} waiting={waitingFor === s.id} />)
            : <div class="step step-tool knot-running subagent-starting"><span class="knot" aria-hidden="true" /><div class="tool-row"><span class="tool-title">Starting</span></div></div>}
        </div>
        {/* Opened after it ended: the whole report (or why it failed) below its steps. */}
        {!working && item.output ? <pre class="tool-output subagent-report-full">{item.output}</pre> : null}
      </Collapse>
      {/* Folded and done: what it reported, a few lines in the quiet face. */}
      <Collapse open={!open && Boolean(report)} fade>
        <p class="subagent-report">{report}</p>
      </Collapse>
    </div>
  );
}
