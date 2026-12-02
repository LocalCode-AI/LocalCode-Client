import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useState } from "preact/hooks";
import type { Item } from "../state/chat";
import { Diff } from "./Diff";
import { Icon } from "./Icon";
import { Collapse } from "./motion";
import { Permission } from "./Permission";
import { useShownChat } from "./shownChat";
import { chats } from "../state/app";
import { chatKind } from "../state/group";
import { canPreviewFile, openPreview } from "../state/preview";

type ToolItem = Extract<Item, { type: "tool" }>;

// These kinds name a file or a command after the verb, which reads better in the code font.
const CODE_TARGET = new Set(["read", "edit", "delete", "move", "execute"]);

export function ToolTitle({ item }: { item: ToolItem }): JSX.Element {
  const space = item.title.indexOf(" ");
  if (space < 0 || !CODE_TARGET.has(item.kind)) return <span class="tool-title">{item.title}</span>;
  return (
    <span class="tool-title">
      {item.title.slice(0, space)} <span class="tool-target">{item.title.slice(space + 1)}</span>
    </span>
  );
}

export function knotState(item: ToolItem, waiting: boolean): "waiting" | "running" | "failed" | "done" | "cancelled" {
  if (waiting) return "waiting";
  if (item.status === "failed") return "failed";
  if (item.status === "cancelled") return "cancelled";
  if (item.status === "completed") return "done";
  return "running";
}

/** One knot on the thread: a quiet row that opens to show the step's output or diff. */
export const ToolRow = memo(ToolRowImpl);

function ToolRowImpl({ item, waiting }: { item: ToolItem; waiting: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const state = knotState(item, waiting);
  const hasBody = Boolean(item.output || item.diff);
  const bodyId = `tool-${item.id}`;
  // A page, picture or Markdown file of the project the step wrote or read opens in the preview.
  const chatId = useShownChat();
  const chat = chatId ? chats.value.find((c) => c.id === chatId) : undefined;
  const file = state === "done" && chat && chatKind(chat) === "code" && canPreviewFile(item.path) ? item.path : null;

  return (
    <div class={`step step-tool knot-${state}${file ? " has-preview" : ""}`}>
      <span class="knot" aria-hidden="true" />
      {hasBody && !waiting ? (
        <button type="button" class="tool-row" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          <ToolTitle item={item} />
          <StatusMark state={state} />
        </button>
      ) : (
        <div class="tool-row">
          {/* The card below carries the title; the row says why the thread stopped. */}
          {waiting ? <span class="tool-title">Waiting for your answer</span> : <ToolTitle item={item} />}
          <StatusMark state={state} />
        </div>
      )}
      {file && chatId ? (
        <button
          type="button" class="icon-button step-preview" aria-label={`Open in preview: ${file}`} title="Open in preview"
          onClick={() => void openPreview({ kind: "file", chatId, path: file })}
        >
          <Icon name="preview" size={14} />
        </button>
      ) : null}
      {/* The card opens from its knot and folds back into the row once answered. */}
      <Collapse open={waiting} fade><Permission item={item} /></Collapse>
      <Collapse open={open && hasBody && !waiting} id={bodyId}>
        <div class="tool-body">
          {item.diff ? <Diff oldText={item.diff.oldText} newText={item.diff.newText} /> : null}
          {item.output && !item.diff ? <pre class="tool-output">{item.output}</pre> : null}
        </div>
      </Collapse>
    </div>
  );
}

function StatusMark({ state }: { state: ReturnType<typeof knotState> }): JSX.Element | null {
  if (state === "done") return <span class="status-mark is-done" role="img" aria-label="Done"><Icon name="check" size={14} /></span>;
  if (state === "failed") return <span class="status-mark is-failed" role="img" aria-label="Failed"><Icon name="x" size={14} /></span>;
  // Stopped before it finished: a quiet x on the faint knot, not the red of a failure.
  if (state === "cancelled") return <span class="status-mark is-cancelled" role="img" aria-label="Stopped"><Icon name="x" size={14} /></span>;
  // Running and waiting show on the knot alone.
  return null;
}
