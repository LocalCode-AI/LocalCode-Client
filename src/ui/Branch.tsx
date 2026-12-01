import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { WorktreeReview, WorktreeReviewFile } from "../acp/types";
import { chatState } from "../state/app";
import {
  branchBusy, branchWanted, discardBranch, keepBranch, loadWorktree, mergeBranch, reviewBranch, setBranchWanted, worktrees,
} from "../state/worktree";
import { Icon } from "./Icon";
import { Collapse, useLeaving } from "./motion";

/**
 * "Separate branch" in a new project chat: with it on, the first message starts a git worktree on
 * a branch of its own, so the agent's changes stay out of your folder until you merge them. Shown
 * only where the agent says a branch is possible (a git repository with a commit, on a branch).
 */
export function BranchSwitch({ id }: { id: string }): JSX.Element | null {
  useEffect(() => { if (!worktrees.value.has(id)) void loadWorktree(id); }, [id]);
  const view = worktrees.value.get(id);
  if (!view?.available || view.worktree) return null;
  const on = branchWanted.value.has(id);
  const creating = branchBusy.value.has(id);
  return (
    <div class="empty-branch" title="The agent works on a new git branch in a folder of its own. Your folder stays as it is until you merge.">
      <button
        type="button" role="switch" aria-checked={on} aria-labelledby={`branch-${id}`} disabled={creating}
        class={`switch${on ? " is-on" : ""}`} onClick={() => setBranchWanted(id, !on)}
      >
        <span class="switch-knob" />
      </button>
      <span id={`branch-${id}`} class="empty-branch-label">{creating ? "Creating the branch…" : "Separate branch"}</span>
    </div>
  );
}

type Ask = "merge" | "discard" | null;

/**
 * The branch of a chat that works on one, in the header: its name in the code face, and a menu to
 * review the changes, merge them into the branch it came from, keep the branch or discard it.
 */
export function BranchBadge({ id, branch, base }: { id: string; branch: string; base: string }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<WorktreeReview | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useLeaving(open);
  const panel = useLeaving(review);
  const view = worktrees.value.get(id);
  // Its path and state come with the status; a chat opened from the list asks for them once.
  useEffect(() => { if (!view?.worktree) void loadWorktree(id); }, [id]);
  const path = view?.worktree?.path;
  const close = (focusBack = false) => { setOpen(false); if (focusBack) anchor.current?.focus(); };
  return (
    <span class="branch-anchor">
      <button
        ref={anchor} type="button" class="branch-badge" aria-haspopup="menu" aria-expanded={open}
        aria-label={`Branch ${branch}`} title={`Working on ${branch}, from ${base}${path ? `, in ${path}` : ""}`}
        onClick={() => { setOpen(!open); if (!open) void loadWorktree(id); }}
      >
        <span class="branch-knot" aria-hidden="true" />
        <span class="branch-name">{branch}</span>
      </button>
      {menu.shown ? (
        <BranchMenu
          id={id} base={base} anchor={anchor} leaving={menu.leaving} onAnimationEnd={menu.onAnimationEnd} onClose={close}
          onReview={async () => { close(); const r = await reviewBranch(id); if (r) setReview(r); }}
        />
      ) : null}
      {panel.shown ? <ReviewPanel review={panel.shown} leaving={panel.leaving} onAnimationEnd={panel.onAnimationEnd} onClose={() => { setReview(null); anchor.current?.focus(); }} /> : null}
    </span>
  );
}

function BranchMenu({ id, base, anchor, leaving, onAnimationEnd, onClose, onReview }: {
  id: string; base: string; anchor: { current: HTMLElement | null }; leaving: boolean;
  onAnimationEnd: (e: AnimationEvent) => void; onClose: (focusBack?: boolean) => void; onReview: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Merge and discard ask first, in their own place; the question starts on No, so Enter alone does nothing.
  const [ask, setAsk] = useState<Ask>(null);
  const asked = useRef<Ask>(null);
  const running = chatState(id).value.running;
  const busy = branchBusy.value.has(id);
  const view = worktrees.value.get(id)?.worktree;
  const items = () => [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
  useEffect(() => {
    if (ask) { asked.current = ask; items().find((b) => b.textContent === "No")?.focus(); }
    else if (asked.current) ref.current?.querySelector<HTMLElement>(`[data-ask="${asked.current}"]`)?.focus();
    else items()[0]?.focus();
  }, [ask]);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(true); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving]);

  // Under the badge, left edges together.
  const [pos, setPos] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (r) setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 8 - (ref.current?.offsetWidth ?? 220))), top: r.bottom + 4 });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const n = list.length;
    let next: number;
    switch (e.key) {
      case "ArrowDown": next = (at + 1) % n; break;
      case "ArrowUp": next = at <= 0 ? n - 1 : at - 1; break;
      case "Home": next = 0; break;
      case "End": next = n - 1; break;
      case "Tab": e.preventDefault(); onClose(true); return;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    list[next]?.focus();
  };

  const go = (fn: (id: string) => Promise<void>) => { onClose(true); void fn(id); };
  const stillWorking = running ? "Wait until the turn ends" : undefined;
  const changes = view ? view.changed + (view.ahead ?? 0) : 0;
  const confirm = (what: "merge" | "discard", question: string, yes: () => void) => (
    <div class="row-menu-confirm" role="group" aria-label={question}>
      <span class="row-menu-ask">{question}</span>
      <button type="button" role="menuitem" class={what === "discard" ? "danger" : undefined} onClick={yes}>Yes</button>
      <button type="button" role="menuitem" onClick={() => setAsk(null)}>No</button>
    </div>
  );

  return (
    <div
      ref={ref} class={`row-menu branch-menu${leaving ? " is-leaving" : ""}`} role="menu" aria-label="Branch"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown}
    >
      <button type="button" role="menuitem" disabled={busy} onClick={onReview}>Review changes</button>
      {ask === "merge" ? confirm("merge", `Merge into ${base}?`, () => go(mergeBranch)) : (
        <button type="button" role="menuitem" data-ask="merge" disabled={busy || running} title={stillWorking} onClick={() => setAsk("merge")}>
          {`Merge into ${base}`}
        </button>
      )}
      <button
        type="button" role="menuitem" disabled={busy || running}
        title={stillWorking ?? "Keeps the branch with all its changes and removes its folder"} onClick={() => go(keepBranch)}
      >
        Keep branch
      </button>
      <div class="row-menu-sep" role="separator" />
      {ask === "discard" ? confirm("discard", changes ? "Discard the changes?" : "Discard branch?", () => go(discardBranch)) : (
        <button
          type="button" role="menuitem" class="danger" data-ask="discard" disabled={busy || running}
          title={stillWorking ?? "Deletes the branch and its folder"} onClick={() => setAsk("discard")}
        >
          Discard branch
        </button>
      )}
    </div>
  );
}

const MARK: Record<WorktreeReviewFile["status"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };

interface DiffRow { kind: "add" | "del" | "same" | "hunk"; old?: number; new?: number; text: string }

/** The unified diff split by file (its path on the `+++` or `---` line), each as rows with line numbers. */
export function splitDiff(diff: string): Map<string, DiffRow[]> {
  const out = new Map<string, DiffRow[]>();
  let rows: DiffRow[] | null = null;
  let minus = "";
  let oldN = 0, newN = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) { rows = null; minus = ""; continue; }
    if (line.startsWith("--- ")) { minus = line.slice(4).replace(/^a\//, ""); continue; }
    if (line.startsWith("+++ ")) {
      const plus = line.slice(4).replace(/^b\//, "");
      const path = plus === "/dev/null" ? minus : plus;
      rows = [];
      out.set(path, rows);
      continue;
    }
    if (!rows) continue;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      oldN = Number(h[1]); newN = Number(h[2]);
      // A file's first change at its top hides nothing above it: no gap row.
      const context = h[3].trim();
      if (rows.length || context || Math.max(oldN, newN) > 1) rows.push({ kind: "hunk", text: context });
      continue;
    }
    if (line.startsWith("+")) rows.push({ kind: "add", new: newN++, text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ kind: "del", old: oldN++, text: line.slice(1) });
    else if (line.startsWith(" ")) rows.push({ kind: "same", old: oldN++, new: newN++, text: line.slice(1) });
  }
  return out;
}

const SIGN = { add: "+", del: "-", same: " " } as const;
/** The review's widest, as in .branch-review. */
const REVIEW_W = 820;
const MAX_ROWS = 600;

function FileDiff({ rows }: { rows: DiffRow[] }): JSX.Element {
  if (!rows.length) return <div class="diff branch-diff"><div class="diff-gap">No text changes (a binary file, or only its mode).</div></div>;
  return (
    <div class="diff branch-diff" role="table" aria-label="Changes">
      {rows.slice(0, MAX_ROWS).map((r, i) => r.kind === "hunk" ? (
        <div key={i} class="diff-gap" role="row">{r.text || "⋯"}</div>
      ) : (
        <div key={i} class={`diff-line diff-${r.kind}`} role="row">
          <span class="diff-num">{r.old ?? ""}</span>
          <span class="diff-num">{r.new ?? ""}</span>
          <span class="diff-sign">{SIGN[r.kind]}</span>
          <span class="diff-text">{r.text}</span>
        </div>
      ))}
      {rows.length > MAX_ROWS ? <div class="diff-gap">{rows.length - MAX_ROWS} more lines not shown</div> : null}
    </div>
  );
}

/** What the branch changed against the one it came from: one row per file, each opens to its diff. */
function ReviewPanel({ review, leaving, onAnimationEnd, onClose }: {
  review: WorktreeReview; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void; onClose: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const byFile = splitDiff(review.diff);
  // One file opens at once; with more, each opens on its own.
  const [openFiles, setOpenFiles] = useState<ReadonlySet<string>>(() => new Set(review.files.length === 1 ? [review.files[0].path] : []));
  const added = review.files.reduce((n, f) => n + f.added, 0);
  const removed = review.files.reduce((n, f) => n + f.removed, 0);
  useEffect(() => {
    if (leaving) return;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const down = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.(".branch-anchor")) onClose();
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("mousedown", down);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("mousedown", down); };
  }, [leaving]);
  // Over the chat it belongs to, not the whole window (the sidebar stays in view).
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = ref.current?.closest(".chat")?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(280, Math.min(REVIEW_W, r.width - 48));
      setBox({ left: r.left + (r.width - width) / 2, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  const toggle = (p: string) => setOpenFiles((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const files = review.files.length;
  return (
    <div
      ref={ref} class={`branch-review${leaving ? " is-leaving" : ""}`} role="dialog" aria-label={`Changes on ${review.branch}`} tabIndex={-1}
      style={box ? { left: `${box.left}px`, width: `${box.width}px`, marginLeft: 0 } : undefined}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd}
    >
      <div class="branch-review-head">
        <div class="branch-review-title">
          <span class="branch-knot" aria-hidden="true" />
          <span class="branch-name">{review.branch}</span>
          <span class="micro">{`against ${review.base}`}</span>
        </div>
        <span class="micro branch-review-count">
          {files ? `${files} ${files === 1 ? "file" : "files"}, ` : ""}<span class="branch-plus">+{added}</span> <span class="branch-minus">-{removed}</span>
        </span>
        <button type="button" class="icon-button" aria-label="Close" title="Close" onClick={onClose}><Icon name="x" /></button>
      </div>
      <div class="branch-review-body">
        {files === 0 ? <p class="branch-review-none">{`No changes against ${review.base} yet.`}</p> : null}
        {review.files.map((f) => {
          const on = openFiles.has(f.path);
          return (
            <div key={f.path} class={`branch-file${on ? " is-open" : ""}`}>
              <button type="button" class="branch-file-row" aria-expanded={on} onClick={() => toggle(f.path)}>
                <Icon name="chevron-right" />
                <span class={`branch-mark mark-${f.status}`} title={f.status}>{MARK[f.status]}</span>
                <span class="branch-path" title={f.path}>{f.path}</span>
                <span class="micro"><span class="branch-plus">+{f.added}</span> <span class="branch-minus">-{f.removed}</span></span>
              </button>
              <Collapse open={on}><FileDiff rows={byFile.get(f.path) ?? []} /></Collapse>
            </div>
          );
        })}
        {review.truncated ? <p class="branch-review-none">The diff is longer than shown here; git diff in the branch's folder has all of it.</p> : null}
      </div>
    </div>
  );
}
