import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { QueuedMessage } from "../acp/types";
import { noteInActiveChat } from "../state/app";
import { chatQueues, editQueued, queueOf, removeQueued, resumeQueue } from "../state/queue";
import { Icon } from "./Icon";
import { Collapse } from "./motion";

interface Row { item: QueuedMessage; open: boolean }

/**
 * The rows to draw: what waits now, in its order, and what just left (started, removed), kept a
 * moment for its way out. A message that comes back (an edit) keeps its row.
 */
export function keepRows(prev: Row[], items: QueuedMessage[]): Row[] {
  const now = new Set(items.map((it) => it.id));
  const next: Row[] = items.map((item) => ({ item, open: true }));
  prev.forEach((r, i) => {
    if (now.has(r.item.id)) return;
    // It leaves from where it stood: after the nearest row before it that is still drawn.
    const before = prev.slice(0, i).reverse().find((p) => next.some((n) => n.item.id === p.item.id));
    const at = before ? next.findIndex((n) => n.item.id === before.item.id) + 1 : 0;
    next.splice(at, 0, { item: r.item, open: false });
  });
  // A closed row draws nothing once it has left, so only the last few are kept.
  let closed = next.filter((r) => !r.open).length;
  return next.filter((r) => r.open || closed-- <= MAX_LEAVING);
}

const MAX_LEAVING = 8;

/**
 * What waits in a LocalCode chat, above its composer: your queued messages as quiet cards, each to
 * edit or remove, and a steer until the model has it. A stop pauses them; Resume sends them on.
 */
export function QueueBar({ id }: { id: string }): JSX.Element | null {
  const queue = queueOf(id, chatQueues.value);
  const rows = useRef<{ id: string; rows: Row[] }>({ id, rows: [] });
  if (rows.current.id !== id) rows.current = { id, rows: [] };
  rows.current.rows = keepRows(rows.current.rows, queue.items);
  const shown = rows.current.rows;
  if (!shown.length) return null;
  return (
    <div class="queue-wrap">
      <div class="queue" role="region" aria-label="Waiting messages">
        <Collapse open={queue.paused} fade>
          <div class="queue-paused" role="status">
            <span class="queue-knot" aria-hidden="true" />
            <span class="queue-paused-text">Paused. Nothing goes out until you resume.</span>
            <button type="button" class="text-button" onClick={() => void act(resumeQueue(id))}>Resume</button>
          </div>
        </Collapse>
        {shown.map((r) => (
          <Collapse key={r.item.id} open={r.open} fade>
            <QueuedCard chatId={id} item={r.item} />
          </Collapse>
        ))}
      </div>
    </div>
  );
}

/** A queue request failed (the message started meanwhile, the agent stopped): the chat says why. */
async function act(done: Promise<string | null>): Promise<boolean> {
  const err = await done;
  if (err) noteInActiveChat(err, "error");
  return !err;
}

function label(item: QueuedMessage): string {
  if (item.kind === "steer") return "Steering";
  if (item.from !== undefined) return item.from ? `From ${item.from}` : "From another agent";
  return "Queued";
}

function QueuedCard({ chatId, item }: { chatId: string; item: QueuedMessage }): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const steer = item.kind === "steer";
  // Yours to change: not a steer on its way, not another agent's message.
  const own = !steer && item.from === undefined;

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [editing]);

  const startEdit = () => {
    setEditing(item.text);
    requestAnimationFrame(() => {
      const el = area.current;
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  };
  const save = async () => {
    const text = editing?.trim();
    if (!text) return setEditing(null);
    if (text !== item.text.trim() && !(await act(editQueued(chatId, item.id, text)))) return;
    setEditing(null);
  };

  return (
    <div class={`queued${steer ? " is-steer" : ""}${editing !== null ? " is-editing" : ""}`}>
      <span class="queued-knot" aria-hidden="true" />
      <span class="queued-label micro">{label(item)}</span>
      {editing !== null ? (
        <textarea
          ref={area} class="queued-edit" rows={1} value={editing} aria-label="Edit the queued message"
          onInput={(e) => { setEditing(e.currentTarget.value); e.currentTarget.style.height = "auto"; e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`; }}
          onKeyDown={(e) => {
            // Its own Escape: it undoes the edit and must not also stop the task.
            if (e.key === "Escape") { e.preventDefault(); setEditing(null); }
            else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void save(); }
          }}
          onBlur={() => void save()}
        />
      ) : (
        <span class="queued-text" title={item.text}>{item.text}</span>
      )}
      {steer ? <span class="queued-when micro">next step</span> : null}
      {editing === null && !steer ? (
        <span class="queued-actions">
          {own ? <button type="button" class="text-button" onClick={startEdit}>Edit</button> : null}
          <button
            type="button" class="icon-button queued-remove" aria-label={`Remove: ${item.text.slice(0, 60)}`} title="Remove"
            onClick={() => void act(removeQueued(chatId, item.id))}
          >
            <Icon name="x" size={14} />
          </button>
        </span>
      ) : null}
    </div>
  );
}
