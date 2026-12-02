import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { BoardView, PlanItem, ThreadAgent, ThreadRecord, ThreadStatus } from "../acp/types";
import { commandKey, keyLabel } from "../keys";
import { chats, openChat } from "../state/app";
import { AGENT_NAMES } from "../state/group";
import { canOpenBeside, openBeside } from "../state/split";
import { boardBusy, boards, canTake, cleanPlan, dropPlan, loadBoard, resumeThreads, startThreads, stopThreads } from "../state/threads";
import { BranchBadge } from "./Branch";
import { Icon } from "./Icon";

// A coordinator's threads, at the end of its conversation: one calm card of ink with a knot per
// thread on a small thread of its own, like the to-do list. Each row says who works on it, on which
// branch, its latest step, and whether it works, waits for you or is done. A row opens its thread
// (with Ctrl or Cmd beside this chat); its branch badge has the branch's own actions (review, merge,
// keep, discard). While the coordinator's plan waits for you, the card is the plan, to change and
// start.

const STATUS_LABEL: Record<ThreadStatus, string> = {
  queued: "Queued", starting: "Starting", running: "Running", waiting: "Waits for you",
  done: "Done", failed: "Failed", cancelled: "Stopped", stopped: "Stopped",
};

const agentLabel = (a: ThreadAgent) => (a === "localcode" ? "LocalCode" : AGENT_NAMES[a] ?? a);

/** The card's head line: what the threads do as a whole. */
export function boardHead(b: BoardView): string {
  if (b.plan) return `Plan, ${b.plan.length} ${b.plan.length === 1 ? "thread" : "threads"}`;
  const ended = b.threads.filter((t) => t.status === "done").length;
  return `${ended} of ${b.threads.length} done`;
}

export function ThreadBoard({ id }: { id: string }): JSX.Element | null {
  const board = boards.value.get(id);
  const summary = chats.value.find((c) => c.id === id);
  // A coordinator opened after a restart asks for its board once.
  useEffect(() => { if (!board && summary?.threads) void loadBoard(id); }, [id, !!summary?.threads]);
  // Threads that start while the card is on screen grow in; the ones it opened with are just there.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = !!board; });
  if (!board || (!board.plan && !board.threads.length)) return null;
  const busy = boardBusy.value.has(id);
  const working = board.threads.some((t) => t.status === "starting" || t.status === "running" || t.status === "waiting" || t.status === "queued");
  return (
    <section class={`tb is-${board.state}`} aria-label="Threads">
      <div class="tb-head">
        <span class="tb-knot" aria-hidden="true" />
        <span class="tb-name"><Icon name="thread" size={14} />Threads</span>
        <span class="tb-count micro">{boardHead(board)}</span>
        <span class="tb-tools">
          {board.paused && !board.plan ? (
            <button type="button" class="text-button" disabled={busy} onClick={() => void resumeThreads(id)}>Resume</button>
          ) : null}
          {working && !board.plan ? (
            <button type="button" class="text-button tb-stop" disabled={busy} onClick={() => void stopThreads(id)}>Stop all</button>
          ) : null}
        </span>
      </div>
      <p class="tb-goal" title={board.goal}>{board.goal}</p>
      {board.threads.length ? (
        <ol class="tb-list" aria-label="Threads">
          {board.threads.map((t) => <ThreadRow key={t.index} board={board} t={t} busy={busy} grow={mounted.current} />)}
        </ol>
      ) : null}
      {board.plan ? <PlanEditor key={JSON.stringify(board.plan)} board={board} busy={busy} /> : null}
      {board.threads.length && !board.plan ? <p class="tb-foot micro">{footText(board)}</p> : null}
    </section>
  );
}

/** How many run at once, and why it is so few with a local model. */
function footText(b: BoardView): string {
  const queued = b.threads.filter((t) => t.status === "queued").length;
  const at = `${b.parallel} at once`;
  if (b.paused && queued) return `${queued} queued, waiting for you to resume. ${at}.`;
  if (queued) return `${queued} queued. ${at}; more need a model server that serves them in parallel (Settings, threads at once).`;
  return `${at}. Review, merge or discard each branch from its badge.`;
}

function ThreadRow({ board, t, busy, grow }: { board: BoardView; t: ThreadRecord; busy: boolean; grow: boolean }): JSX.Element {
  // Decided when the row mounts: a thread added while the card is on screen grows in.
  const [fresh] = useState(grow);
  const open = (e: MouseEvent) => {
    if (!t.chatId) return;
    if (commandKey(e) && canOpenBeside(t.chatId)) openBeside(t.chatId);
    else void openChat(t.chatId);
  };
  const live = t.status === "running" || t.status === "starting";
  const branch = t.chatId && t.branch && t.base && t.agent === "localcode" && t.outcome !== "kept" && t.outcome !== "discarded";
  const detail = live ? t.lastStep : t.status === "failed" ? t.error : t.status === "done" ? t.result?.split("\n").find((l) => l.trim()) : t.status === "waiting" ? "Open it to answer" : undefined;
  return (
    <li class={`tb-entry is-${t.status}${fresh ? " is-new" : ""}`}>
      <div class="tb-clip">
        <div class="tb-row">
          <span class="tb-node" aria-hidden="true">
            <span class="tb-box" />
            <Icon name="check" size={12} />
          </span>
          <span class="tb-index micro" aria-hidden="true">{t.index}</span>
          <button
            type="button" class="tb-title" disabled={!t.chatId} onClick={open}
            title={t.chatId ? `Open ${t.title} (${keyLabel("Click")} opens it beside this chat)` : "Starts when a slot is free"}
          >
            {t.title}
          </button>
          {t.agent !== "localcode" ? <span class="tb-agent"><span class={`agent-mark agent-${t.agent}`} aria-hidden="true" />{agentLabel(t.agent)}</span> : null}
          {branch ? <BranchBadge id={t.chatId!} branch={t.branch!} base={t.base!} /> : null}
          {t.outcome ? <span class="tb-outcome micro">{t.outcome}</span> : null}
          <span class={`tb-status micro is-${t.status}`}>{STATUS_LABEL[t.status]}</span>
          {(live || t.status === "waiting" || t.status === "queued") ? (
            <button type="button" class="icon-button tb-quick" aria-label={`Stop ${t.title}`} title="Stop" disabled={busy} onClick={() => void stopThreads(board.coordinator, t.index)}>
              <Icon name="stop" size={14} />
            </button>
          ) : null}
        </div>
        {detail ? <p class={`tb-detail${t.status === "failed" ? " is-failed" : ""}`} title={detail}>{detail}</p> : null}
        {t.note && t.agent !== "localcode" && live ? <p class="tb-detail">{t.note}</p> : null}
      </div>
    </li>
  );
}

const blankRow = (): PlanItem => ({ title: "", task: "", agent: "localcode" });

/** The proposed plan, to change and start: a title, a task and who does it, per thread. */
function PlanEditor({ board, busy }: { board: BoardView; busy: boolean }): JSX.Element {
  const [rows, setRows] = useState<PlanItem[]>(() => board.plan!.map((p) => ({ ...p })));
  const first = useRef<HTMLInputElement>(null);
  const plan = cleanPlan(rows);
  const set = (i: number, part: Partial<PlanItem>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...part } : r)));
  const agents = board.agents.length ? board.agents : (["localcode"] as ThreadAgent[]);
  return (
    <div class="tb-plan">
      <ol class="tb-plan-list">
        {rows.map((r, i) => (
          <li key={i} class="tb-plan-row">
            <span class="tb-index micro" aria-hidden="true">{i + 1}</span>
            <div class="tb-plan-fields">
              <div class="tb-plan-line">
                <input
                  ref={i === 0 ? first : undefined} class="tb-input tb-plan-title" value={r.title} placeholder="Title"
                  aria-label={`Title of thread ${i + 1}`} onInput={(e) => set(i, { title: e.currentTarget.value })}
                />
                <select class="tb-select" value={r.agent} aria-label={`Who does thread ${i + 1}`} onChange={(e) => set(i, { agent: e.currentTarget.value as ThreadAgent })}>
                  {agents.map((a) => <option key={a} value={a} disabled={!canTake(board, a)}>{agentLabel(a)}</option>)}
                </select>
                <button type="button" class="icon-button" aria-label={`Remove thread ${i + 1}`} title="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  <Icon name="x" size={14} />
                </button>
              </div>
              <textarea
                class="tb-input tb-plan-task" rows={2} value={r.task} placeholder="What this thread does, on its own"
                aria-label={`Task of thread ${i + 1}`} onInput={(e) => set(i, { task: e.currentTarget.value })}
              />
              {r.agent !== "localcode" ? <p class="tb-plan-hint micro">{agentLabel(r.agent)} works in your folder: no separate branch.</p> : null}
            </div>
          </li>
        ))}
      </ol>
      {rows.length < 8 ? (
        <button type="button" class="text-button tb-add" onClick={() => setRows([...rows, blankRow()])}><Icon name="plus" size={14} />Add thread</button>
      ) : null}
      <div class="tb-plan-actions">
        <button type="button" class="button-primary" disabled={busy || !plan.length} onClick={() => void startThreads(board.coordinator, plan)}>
          {plan.length === 1 ? "Start 1 thread" : `Start ${plan.length} threads`}
        </button>
        <button type="button" class="button-quiet" disabled={busy} onClick={() => void dropPlan(board.coordinator)}>Drop plan</button>
        <span class="tb-plan-note micro">{board.parallel} at once, each on its own branch</span>
      </div>
    </div>
  );
}
