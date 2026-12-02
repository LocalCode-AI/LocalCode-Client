import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ChangedFile, Hunk } from "../acp/types";
import {
  addComment, changeCounts, changesLayout, changesOf, changesOpen, clearComments, closeChanges, drafts, loadChanges, loadSummary,
  removeComment, reverting, revertChange, sendComments, setChangesLayout, toggleChanges, whereOf, type DraftComment,
} from "../state/changes";
import type { ChatState } from "../state/chat";
import { gapBetween, hunkRows } from "./HunkDiff";
import { Icon } from "./Icon";
import { Collapse, useLeaving } from "./motion";
import { Segments } from "./Segments";
import { useChatField } from "./useChat";

// The changes view of a chat: what the agent changed, file by file, as a thread of changes. Each
// change hangs off a knot like a step off the chat's thread; a click on a line number picks a line
// to comment on (Shift for a range), and the comments go to the agent together as your message.
// A file or one change of it goes back after a Yes.

const pickRunning = (s: ChatState) => s.running;
const pickSaid = (s: ChatState) => s.items.length > 0;
const MINUS = "−";
/** Rows shown per file at most. */
const MAX_ROWS = 800;
/** Wide enough for old and new side by side. */
const SPLIT_MIN = 720;
const MARK: Record<ChangedFile["status"], string> = { added: "A", modified: "M", deleted: "D" };
const SIGN = { same: " ", del: "-", add: "+" } as const;

/** The "+12 −3" in the chat's header: what the agent changed here; a click opens the view. */
export function ChangesCount({ id }: { id: string }): JSX.Element | null {
  const running = useChatField(id, pickRunning);
  const said = useChatField(id, pickSaid);
  // Asked once the chat shows and again after each turn: the turn is what changes files. A chat
  // with nothing in it yet changed nothing.
  useEffect(() => { if (!running && said) void loadSummary(id); }, [id, running, said]);
  const count = changeCounts.value.get(id);
  const open = changesOpen.value.has(id);
  if (!open && (!count || count.files === 0)) return null;
  const files = count?.files ?? 0;
  return (
    <button
      type="button" class={`changes-count${open ? " is-open" : ""}`} aria-expanded={open} aria-controls={`changes-${id}`}
      aria-label={`Changes: ${files} ${files === 1 ? "file" : "files"}, ${count?.added ?? 0} lines added, ${count?.removed ?? 0} removed`}
      title="What the agent changed in this chat" onClick={() => toggleChanges(id)}
    >
      <span class="changes-plus">+{count?.added ?? 0}</span>
      <span class="changes-minus">{MINUS}{count?.removed ?? 0}</span>
    </button>
  );
}

/** The panel at the chat's right edge, while it is open (and for its way out). */
export function ChangesPanel({ id }: { id: string }): JSX.Element | null {
  const { shown, leaving, onAnimationEnd } = useLeaving(changesOpen.value.has(id) ? id : null);
  // Opened before a reload of the page: its list comes again.
  useEffect(() => { if (changesOpen.value.has(id) && !changesOf.value.get(id)?.data) void loadChanges(id); }, [id]);
  if (!shown) return null;
  return <Panel id={id} leaving={leaving} onAnimationEnd={onAnimationEnd} />;
}

// ── rows ─────────────────────────────────────────────────────────────────────

type LineRow = { kind: "same" | "del" | "add"; text: string; old?: number; new?: number; hunk: number; i: number };
type Row = { kind: "hunk"; hunk: number; where: string } | { kind: "gap"; count: number } | LineRow;

/** Where a change sits in the file as it is now: "line 8", "lines 8 to 9". */
function changeWhere(h: Hunk): string {
  const n = h.newLines.length;
  if (n === 0) return `removed at line ${h.newStart}`;
  return n > 1 ? `lines ${h.newStart} to ${h.newStart + n - 1}` : `line ${h.newStart}`;
}

/** A file's rows: each change with its header, the lines numbered `i` from 0 for picking. */
export function fileRows(f: ChangedFile): Row[] {
  const rows: Row[] = [];
  let i = 0;
  f.hunks.forEach((h, k) => {
    const gap = k === 0 ? Math.max(0, h.oldStart - h.before.length - 1) : gapBetween(f.hunks[k - 1], h);
    if (gap > 0) rows.push({ kind: "gap", count: gap });
    rows.push({ kind: "hunk", hunk: k, where: changeWhere(h) });
    // The "line" after a file's last newline is no line: the last change shows none.
    const shown = k === f.hunks.length - 1 && h.after[h.after.length - 1] === "" ? { ...h, after: h.after.slice(0, -1) } : h;
    for (const r of hunkRows(shown)) rows.push({ ...r, hunk: k, i: i++ });
  });
  return rows;
}

/** The comment a picked range would make: new lines when it has any, else the removed ones. */
export function draftFor(path: string, lines: LineRow[]): Omit<DraftComment, "text"> | null {
  if (!lines.length) return null;
  const news = lines.map((r) => r.new).filter((n): n is number => n !== undefined);
  const olds = lines.map((r) => r.old).filter((n): n is number => n !== undefined);
  const side = news.length ? "new" : "old";
  const nums = side === "new" ? news : olds;
  return { path, side, line: Math.min(...nums), end: Math.max(...nums), snippet: lines.map((r) => `${SIGN[r.kind]}${r.text}`) };
}

/** The row a comment hangs under: its last line, or null when the diff no longer shows it. */
function anchorOf(d: DraftComment, rows: Row[]): number | null {
  for (let k = rows.length - 1; k >= 0; k--) {
    const r = rows[k];
    if (r.kind === "hunk" || r.kind === "gap") continue;
    if (d.side === "new" ? r.new === d.end && r.kind !== "del" : r.old === d.end && r.kind === "del") return r.i;
  }
  return null;
}

interface Pick { path: string; anchor: number; from: number; to: number }
type Ask = { path: string; hunk?: number } | null;

function Panel({ id, leaving, onAnimationEnd }: { id: string; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const state = changesOf.value.get(id);
  const data = state?.data ?? null;
  const running = useChatField(id, pickRunning);
  const busy = reverting.value.has(id);
  const comments = drafts.value.get(id) ?? [];
  const [openFiles, setOpenFiles] = useState<ReadonlySet<string> | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [wide, setWide] = useState(false);

  // Up to five files open by themselves; more start closed, each opens on its own.
  const isOpen = (p: string) => openFiles ? openFiles.has(p) : (data?.files.length ?? 0) <= 5;
  const toggle = (p: string) => setOpenFiles((s) => {
    const cur = s ?? new Set((data?.files ?? []).filter((f) => isOpen(f.path)).map((f) => f.path));
    const n = new Set(cur);
    if (n.has(p)) n.delete(p); else n.add(p);
    return n;
  });

  useEffect(() => { if (!leaving) ref.current?.focus(); }, []);
  // Side by side only where there is room for it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.getBoundingClientRect().width >= SPLIT_MIN);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (ask) { setAsk(null); return; }
    if (pick) { setPick(null); return; }
    closeChanges(id);
  };

  const files = data?.files ?? [];
  const split = wide && changesLayout.value === "split";
  const what = data?.source === "branch" ? `on ${data.branch}, against ${data.base}` : "by the agent in this chat";
  const stillWorking = running ? "Wait until the turn ends" : undefined;

  return (
    <aside
      ref={ref} id={`changes-${id}`} class={`changes-panel${leaving ? " is-leaving" : ""}`} aria-label="Changes" tabIndex={-1}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown}
    >
      <div class="changes-head">
        <div class="changes-title">
          <span class="changes-knot" aria-hidden="true" />
          <h2>Changes</h2>
          <span class="micro changes-what">{what}</span>
        </div>
        {data ? (
          <span class="micro changes-total">
            {`${files.length} ${files.length === 1 ? "file" : "files"}, `}
            <span class="changes-plus">+{data.added}</span> <span class="changes-minus">{MINUS}{data.removed}</span>
          </span>
        ) : null}
        {wide ? (
          <>
            <span id={`changes-layout-${id}`} class="sr-only">Layout</span>
            <Segments
              choices={["unified", "split"]} cur={changesLayout.value} labelId={`changes-layout-${id}`}
              pick={(c) => setChangesLayout(c as "unified" | "split")} labelOf={(c) => (c === "split" ? "Side by side" : "Unified")}
            />
          </>
        ) : null}
        <button type="button" class="icon-button" aria-label="Refresh" title="Look again" onClick={() => void loadChanges(id)}>
          <Icon name="retry" />
        </button>
        <button type="button" class="icon-button" aria-label="Close" title="Close (Esc)" onClick={() => closeChanges(id)}>
          <Icon name="x" />
        </button>
      </div>

      <div class="changes-body">
        {state?.error && !data ? <p class="changes-none">{`Could not load the changes: ${state.error}`}</p> : null}
        {!data && !state?.error ? <p class="changes-none">Looking at the changes…</p> : null}
        {data && files.length === 0 ? (
          <p class="changes-none">
            {data.source === "branch" ? `No changes on ${data.branch} against ${data.base} yet.` : "The agent changed no files in this chat yet."}
          </p>
        ) : null}
        {data?.incomplete ? <p class="changes-note">Some older changes fell off; those files show from their oldest content on record.</p> : null}
        {files.map((f) => (
          <FileBlock
            key={f.path} id={id} file={f} open={isOpen(f.path)} onToggle={() => toggle(f.path)} split={split}
            pick={pick?.path === f.path ? pick : null} setPick={setPick}
            comments={comments.map((d, k) => ({ d, k })).filter((c) => c.d.path === f.path)}
            ask={ask?.path === f.path ? ask : null} setAsk={setAsk} disabled={busy || running} disabledWhy={stillWorking}
          />
        ))}
        {data?.truncated ? <p class="changes-note">More files changed than are listed here.</p> : null}
        {data?.source === "chat" && files.length ? <p class="changes-note">Changes made by shell commands are not listed.</p> : null}
      </div>

      <Collapse open={comments.length > 0} fade>
        <div class="changes-foot">
          <span class="micro">{`${comments.length} ${comments.length === 1 ? "comment" : "comments"}`}</span>
          <button type="button" class="text-button" onClick={() => clearComments(id)}>Clear</button>
          <button
            type="button" class="button-primary" onClick={() => void sendComments(id)}
            title={running ? "They wait until the turn ends, then go to the agent" : "Sends them to the agent as your message"}
          >
            Send to agent
          </button>
        </div>
      </Collapse>
    </aside>
  );
}

function FileBlock({ id, file, open, onToggle, split, pick, setPick, comments, ask, setAsk, disabled, disabledWhy }: {
  id: string; file: ChangedFile; open: boolean; onToggle: () => void; split: boolean;
  pick: Pick | null; setPick: (p: Pick | null) => void; comments: Array<{ d: DraftComment; k: number }>;
  ask: Ask; setAsk: (a: Ask) => void; disabled: boolean; disabledWhy?: string;
}): JSX.Element {
  const rows = useMemo(() => fileRows(file), [file]);
  // A file open as the panel comes in is simply there; only a click opens or closes it in motion.
  const [moved, setMoved] = useState(false);
  const asking = ask && ask.hunk === undefined;
  const question = file.status === "added" ? "Delete this new file?" : "Revert this file?";
  return (
    <div class={`changes-file${open ? " is-open" : ""}`}>
      <div class="changes-file-row">
        <button type="button" class="changes-file-open" aria-expanded={open} onClick={() => { setMoved(true); onToggle(); }}>
          <Icon name="chevron-right" />
          <span class={`branch-mark mark-${file.status}`} title={file.status}>{MARK[file.status]}</span>
          <span class="branch-path" title={file.path}>{file.path}</span>
          <span class="micro"><span class="changes-plus">+{file.added}</span> <span class="changes-minus">{MINUS}{file.removed}</span></span>
        </button>
        {asking ? (
          <Confirm question={question} onYes={() => { setAsk(null); void revertChange(id, file); }} onNo={() => setAsk(null)} />
        ) : (
          <button
            type="button" class="icon-button changes-revert" disabled={disabled || file.note === "unavailable"}
            aria-label={`Revert ${file.path}`}
            title={file.note === "unavailable" ? "Its content from before was not kept" : disabledWhy ?? (file.status === "added" ? "Delete this file the agent made" : "Revert this file")}
            onClick={() => setAsk({ path: file.path })}
          >
            <Icon name="rewind" />
          </button>
        )}
      </div>
      <Opens open={open} moved={moved}>
        {file.note ? (
          <div class="diff changes-diff">
            <div class="diff-gap">
              {file.note === "binary" ? "A binary file: no lines to show." : file.note === "large" ? "Too large to show here." : "Its content from before was not kept, so there is no diff."}
            </div>
          </div>
        ) : (
          <FileDiff
            id={id} file={file} rows={rows} split={split} pick={pick} setPick={setPick} comments={comments}
            ask={ask} setAsk={setAsk} disabled={disabled} disabledWhy={disabledWhy}
          />
        )}
      </Opens>
    </div>
  );
}

/** Collapse once it was clicked; before that, open is just open (no rows growing as the panel comes in). */
function Opens({ open, moved, children }: { open: boolean; moved: boolean; children: ComponentChildren }): JSX.Element | null {
  if (moved) return <Collapse open={open}>{children}</Collapse>;
  return open ? <div>{children}</div> : null;
}

function FileDiff({ id, file, rows, split, pick, setPick, comments, ask, setAsk, disabled, disabledWhy }: {
  id: string; file: ChangedFile; rows: Row[]; split: boolean; pick: Pick | null; setPick: (p: Pick | null) => void;
  comments: Array<{ d: DraftComment; k: number }>; ask: Ask; setAsk: (a: Ask) => void; disabled: boolean; disabledWhy?: string;
}): JSX.Element {
  const lines = rows.filter((r): r is LineRow => r.kind !== "hunk" && r.kind !== "gap");
  const shown = rows.slice(0, MAX_ROWS);
  const at = new Map<number, Array<{ d: DraftComment; k: number }>>();
  const loose: Array<{ d: DraftComment; k: number }> = [];
  for (const c of comments) {
    const a = anchorOf(c.d, rows);
    if (a === null) loose.push(c);
    else at.set(a, [...(at.get(a) ?? []), c]);
  }

  const choose = (i: number, shift: boolean) => {
    if (shift && pick) setPick({ ...pick, from: Math.min(pick.anchor, i), to: Math.max(pick.anchor, i) });
    else if (pick && pick.from === i && pick.to === i) setPick(null);
    else setPick({ path: file.path, anchor: i, from: i, to: i });
  };
  const picked = (i: number) => !!pick && i >= pick.from && i <= pick.to;
  const num = (r: LineRow, side: "old" | "new") => {
    const n = side === "old" ? r.old : r.new;
    if (n === undefined) return <span class="diff-num" />;
    const label = r.kind === "del" ? `removed line ${n}` : `line ${n}`;
    return (
      <button
        type="button" class="diff-num changes-num" aria-pressed={picked(r.i)} aria-label={`Comment on ${label}`}
        title="Comment on this line (Shift for a range)" onClick={(e) => choose(r.i, (e as MouseEvent).shiftKey)}
      >
        {n}
      </button>
    );
  };

  const after = (i: number) => (
    <>
      {(at.get(i) ?? []).map((c) => <CommentNote key={c.k} id={id} d={c.d} k={c.k} />)}
      {pick && pick.to === i ? (
        <CommentForm
          id={id} draft={draftFor(file.path, lines.filter((r) => picked(r.i)))} onDone={() => setPick(null)}
        />
      ) : null}
    </>
  );

  const hunkHead = (r: Extract<Row, { kind: "hunk" }>) => {
    const asking = ask?.hunk === r.hunk;
    return (
      <div key={`h${r.hunk}`} class="changes-hunk" role="row">
        <span class="changes-hunk-knot" aria-hidden="true" />
        <span class="changes-hunk-label">{`Change ${r.hunk + 1}, ${r.where}`}</span>
        {asking ? (
          <Confirm question="Revert this change?" onYes={() => { setAsk(null); void revertChange(id, file, r.hunk); }} onNo={() => setAsk(null)} />
        ) : file.hunkRevert ? (
          <button
            type="button" class="text-button changes-hunk-revert" disabled={disabled}
            title={disabledWhy ?? "Take this change back"} onClick={() => setAsk({ path: file.path, hunk: r.hunk })}
          >
            Revert
          </button>
        ) : null}
      </div>
    );
  };

  if (split) {
    // Old on the left, new on the right; a change's removed and added lines face each other.
    const out: JSX.Element[] = [];
    let k = 0;
    while (k < shown.length) {
      const r = shown[k];
      if (r.kind === "hunk") { out.push(hunkHead(r)); k++; continue; }
      if (r.kind === "gap") { out.push(<div key={`g${k}`} class="diff-gap" role="row">{r.count === 1 ? "1 unchanged line" : `${r.count} unchanged lines`}</div>); k++; continue; }
      if (r.kind === "same") {
        out.push(
          <div key={`r${r.i}`} class={`changes-pair${picked(r.i) ? " is-picked" : ""}`} role="row">
            <div class="diff-line diff-same">{num(r, "old")}<span class="diff-sign"> </span><span class="diff-text">{r.text}</span></div>
            <div class="diff-line diff-same">{num(r, "new")}<span class="diff-sign"> </span><span class="diff-text">{r.text}</span></div>
          </div>,
          <div key={`a${r.i}`} class="changes-after">{after(r.i)}</div>,
        );
        k++;
        continue;
      }
      const dels: LineRow[] = [];
      const adds: LineRow[] = [];
      while (k < shown.length && (shown[k] as LineRow).kind === "del") dels.push(shown[k++] as LineRow);
      while (k < shown.length && (shown[k] as LineRow).kind === "add") adds.push(shown[k++] as LineRow);
      for (let p = 0; p < Math.max(dels.length, adds.length); p++) {
        const d = dels[p], a = adds[p];
        out.push(
          <div key={`p${d?.i ?? "x"}-${a?.i ?? "x"}`} class={`changes-pair${(d && picked(d.i)) || (a && picked(a.i)) ? " is-picked" : ""}`} role="row">
            {d ? <div class="diff-line diff-del">{num(d, "old")}<span class="diff-sign">-</span><span class="diff-text">{d.text}</span></div> : <div class="diff-line diff-none" />}
            {a ? <div class="diff-line diff-add">{num(a, "new")}<span class="diff-sign">+</span><span class="diff-text">{a.text}</span></div> : <div class="diff-line diff-none" />}
          </div>,
        );
        for (const r2 of [d, a]) if (r2) out.push(<div key={`a${r2.i}`} class="changes-after">{after(r2.i)}</div>);
      }
    }
    return (
      <div class="diff changes-diff is-split" role="table" aria-label={`Changes in ${file.path}`}>
        {out}
        {rows.length > MAX_ROWS ? <div class="diff-gap">{rows.length - MAX_ROWS} more lines not shown</div> : null}
        {loose.map((c) => <CommentNote key={c.k} id={id} d={c.d} k={c.k} />)}
      </div>
    );
  }

  return (
    <div class="diff changes-diff" role="table" aria-label={`Changes in ${file.path}`}>
      {shown.map((r, k) => {
        if (r.kind === "hunk") return hunkHead(r);
        if (r.kind === "gap") return <div key={`g${k}`} class="diff-gap" role="row">{r.count === 1 ? "1 unchanged line" : `${r.count} unchanged lines`}</div>;
        return (
          <div key={`r${r.i}`} class="changes-row">
            <div class={`diff-line diff-${r.kind}${picked(r.i) ? " is-picked" : ""}`} role="row">
              {num(r, "old")}
              {num(r, "new")}
              <span class="diff-sign">{SIGN[r.kind]}</span>
              <span class="diff-text">{r.text}</span>
            </div>
            {after(r.i)}
          </div>
        );
      })}
      {rows.length > MAX_ROWS ? <div class="diff-gap">{rows.length - MAX_ROWS} more lines not shown</div> : null}
      {loose.map((c) => <CommentNote key={c.k} id={id} d={c.d} k={c.k} />)}
    </div>
  );
}

/** A revert asks first, in its own place; the question starts on No, so Enter alone does nothing. */
function Confirm({ question, onYes, onNo }: { question: string; onYes: () => void; onNo: () => void }): JSX.Element {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => { no.current?.focus(); }, []);
  return (
    <span class="changes-confirm" role="group" aria-label={question}>
      <span class="changes-ask">{question}</span>
      <button type="button" class="text-button danger" onClick={onYes}>Yes</button>
      <button type="button" class="text-button" ref={no} onClick={onNo}>No</button>
    </span>
  );
}

/** A comment waiting to be sent, under the line it is about. */
function CommentNote({ id, d, k }: { id: string; d: DraftComment; k: number }): JSX.Element {
  return (
    <div class="changes-comment">
      <span class="changes-comment-where micro">{whereOf(d)}</span>
      <span class="changes-comment-text">{d.text}</span>
      <button type="button" class="icon-button" aria-label={`Remove the comment on ${whereOf(d)}`} title="Remove" onClick={() => removeComment(id, k)}>
        <Icon name="x" />
      </button>
    </div>
  );
}

/** Writing a comment on the picked lines: Enter with Ctrl adds it, Esc lets it go. */
function CommentForm({ id, draft, onDone }: { id: string; draft: Omit<DraftComment, "text"> | null; onDone: () => void }): JSX.Element | null {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { area.current?.focus(); }, []);
  if (!draft) return null;
  const add = () => {
    if (!text.trim()) return;
    addComment(id, { ...draft, text });
    onDone();
  };
  return (
    <div class="changes-form">
      <label class="micro" for={`changes-form-${id}`}>{`Comment on ${whereOf(draft)}`}</label>
      <textarea
        id={`changes-form-${id}`} ref={area} rows={2} value={text} placeholder="What should change here?"
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); }
          else if (e.key === "Escape") { e.stopPropagation(); onDone(); }
        }}
      />
      <div class="changes-form-actions">
        <button type="button" class="text-button" onClick={onDone}>Cancel</button>
        <button type="button" class="button-quiet" disabled={!text.trim()} onClick={add}>Add comment</button>
      </div>
    </div>
  );
}
