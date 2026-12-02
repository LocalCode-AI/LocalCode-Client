import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GoalView } from "../acp/types";
import { noteInActiveChat } from "../state/app";
import {
  chatGoals, clearGoal, editGoal, goalBudgetText, goalProgress, goalStateText, goalTone, loadGoal, pauseGoal, resumeGoal,
} from "../state/goal";
import { Icon } from "./Icon";
import { Collapse } from "./motion";

/** What "More steps", "More time" and "More tokens" add to a goal that used up that part of its budget. */
export const MORE_STEPS = 10;
const MORE_MS = 15 * 60_000;
// The agent takes up to 200 steps, 24 hours and 10M tokens.
const MAX_STEPS = 200;
const MAX_MS = 24 * 3600_000;
const MAX_TOKENS = 10_000_000;

/** A goal request failed (the agent stopped, the budget is used up): the chat says why. */
async function act(done: Promise<string | null>): Promise<boolean> {
  const err = await done;
  if (err) noteInActiveChat(err, "error");
  return !err;
}

/** The line under the goal: what the last check found while it works, else why it stopped. */
export function goalDetail(g: GoalView): string {
  if (g.status === "active") return g.check ? `Last check: ${g.check}` : "";
  // "Met" stands beside it already: only the reason.
  if (g.status === "met") return (g.note ?? "").replace(/^Goal met:?\s*/, "");
  return g.note ?? "";
}

/** The button that gives a used-up goal room again, and the budget it sends; null when nothing ran out or it is at the most. */
export function moreBudget(g: GoalView): { label: string; budget: GoalView["budget"] } | null {
  const b = g.budget;
  const room = { ...b };
  let label = "";
  if (g.used.steps >= b.steps && b.steps < MAX_STEPS) {
    room.steps = Math.min(MAX_STEPS, g.used.steps + MORE_STEPS);
    label = "More steps";
  }
  if (b.ms && g.used.ms >= b.ms && b.ms < MAX_MS) {
    room.ms = Math.min(MAX_MS, g.used.ms + MORE_MS);
    label ||= "More time";
  }
  if (b.tokens && g.used.tokens >= b.tokens && b.tokens < MAX_TOKENS) {
    room.tokens = Math.min(MAX_TOKENS, Math.round(g.used.tokens * 1.5));
    label ||= "More tokens";
  }
  return label ? { label, budget: room } : null;
}

/** Working time as the agent last said, carried on by the clock while a turn or the check runs. */
function useLiveUsed(g: GoalView | undefined): GoalView | undefined {
  const seen = useRef<{ g: GoalView | undefined; at: number }>({ g: undefined, at: 0 });
  if (seen.current.g !== g) seen.current = { g, at: Date.now() };
  const counting = !!g && g.status === "active" && !!g.budget.ms && (g.phase === "working" || g.phase === "checking");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!counting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting]);
  if (!g || !counting) return g;
  return { ...g, used: { ...g.used, ms: g.used.ms + Math.max(0, now - seen.current.at) } };
}

/**
 * The chat's goal, above its composer: a quiet card of inline ink with the goal's knot (blue while
 * it works, breathing; brass when it waits on you; green once met), where it stands, its budget as a
 * hairline that fills, and Pause or Resume, Edit and Clear.
 */
export function GoalBar({ id }: { id: string }): JSX.Element | null {
  useEffect(() => { void loadGoal(id); }, [id]);
  const stored = chatGoals.value.get(id);
  // The last goal stays drawn on its way out after a clear (only in its own chat).
  const last = useRef<{ id: string; goal: GoalView | undefined }>({ id, goal: stored });
  if (last.current.id !== id) last.current = { id, goal: stored };
  if (stored) last.current.goal = stored;
  const goal = useLiveUsed(stored ?? last.current.goal);
  if (!goal) return null;
  return (
    <div class="goal-wrap">
      <Collapse open={!!stored} fade>
        <GoalCard chatId={id} goal={goal} />
      </Collapse>
    </div>
  );
}

function GoalCard({ chatId, goal }: { chatId: string; goal: GoalView }): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const tone = goalTone(goal);
  const detail = goalDetail(goal);
  const more = goal.status === "exhausted" ? moreBudget(goal) : null;
  const progress = goalProgress(goal);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [editing]);

  const startEdit = () => {
    setEditing(goal.text);
    requestAnimationFrame(() => {
      const el = area.current;
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  };
  const save = async () => {
    const text = editing?.replace(/\s+/g, " ").trim();
    if (!text) return setEditing(null);
    if (text !== goal.text && !(await act(editGoal(chatId, { text })))) return;
    setEditing(null);
  };

  return (
    <div class={`goal is-${tone}${editing !== null ? " is-editing" : ""}`} role="region" aria-label="Goal">
      <div class="goal-line">
        <span class="goal-knot" aria-hidden="true" />
        <span class="goal-label micro">Goal</span>
        {editing !== null ? (
          <textarea
            ref={area} class="goal-edit" rows={1} value={editing} aria-label="Edit the goal"
            onInput={(e) => { setEditing(e.currentTarget.value); e.currentTarget.style.height = "auto"; e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`; }}
            onKeyDown={(e) => {
              // Its own Escape: it undoes the edit and must not also stop the task.
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(null); }
              else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void save(); }
            }}
            onBlur={() => void save()}
          />
        ) : (
          <span class="goal-text" title={goal.text}>{goal.text}</span>
        )}
        <span class="goal-state micro" role="status">{goalStateText(goal)}</span>
        {editing === null ? (
          <span class="goal-actions">
            {goal.status === "active" ? (
              <button type="button" class="text-button" onClick={() => void act(pauseGoal(chatId))}>Pause</button>
            ) : more !== null ? (
              <button type="button" class="text-button" onClick={() => void act(editGoal(chatId, { budget: more.budget }))}>{more.label}</button>
            ) : goal.status === "paused" ? (
              <button type="button" class="text-button" onClick={() => void act(resumeGoal(chatId))}>Resume</button>
            ) : null}
            <span class="goal-quiet">
              <button type="button" class="text-button" onClick={startEdit}>Edit</button>
              <button
                type="button" class="icon-button goal-clear" aria-label="Clear goal" title="Clear goal"
                onClick={() => void act(clearGoal(chatId))}
              >
                <Icon name="x" size={14} />
              </button>
            </span>
          </span>
        ) : null}
      </div>
      <div class="goal-meta">
        <span class="goal-budget micro">{goalBudgetText(goal)}</span>
        {detail ? <span class="goal-detail" title={detail}>{detail}</span> : null}
      </div>
      <div
        class="goal-track" role="progressbar" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <span class="goal-fill" style={{ transform: `scaleX(${progress})` }} />
      </div>
    </div>
  );
}
