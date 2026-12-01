import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RewindFilePlan, RewindMode, RewindPreview, RewindResult } from "../acp/types";

/** A user message's "Rewind to here", with what going back would do to the files. */
export interface RewindAsk {
  /** The user item, its number among your messages, and the turn it starts on the thread. */
  itemId: string; turn: number; turnIndex: number;
  /** The button that asked, for where the menu opens. */
  under: DOMRect;
  preview: RewindPreview;
}

// The menu's size before it is measured, and its distance from the window's edges.
const MENU_W = 240, MENU_ROW = 30, MENU_EDGE = 8;
/** Files named in the warning before "and N more". */
const NAMED = 3;

const OPTIONS: Record<RewindMode, string> = { all: "Chat and files", chat: "Chat only", files: "Files only" };

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

function names(files: RewindFilePlan[]): string {
  const shown = files.slice(0, NAMED).map((f) => f.path).join(", ");
  return files.length > NAMED ? `${shown} and ${files.length - NAMED} more` : shown;
}

/** What the menu offers for a preview: the three ways back, or the chat alone when no file changed since. */
export function rewindChoices(p: RewindPreview): { modes: RewindMode[]; moving: RewindFilePlan[]; changed: RewindFilePlan[] } {
  const moving = p.files.filter((f) => f.action !== "none");
  const changed = moving.filter((f) => f.changed && f.action !== "unavailable");
  return { modes: p.tracked && moving.length ? ["all", "chat", "files"] : ["chat"], moving, changed };
}

/**
 * The question in the style of the row menu's delete question: "Rewind to here?" with the ways
 * back as its items, and Cancel, where the focus starts, so Enter alone never rewinds. Files you
 * changed since the agent did are named, and the ways that would undo them read as dangerous.
 */
export function RewindMenu({ ask, onPick, onClose, leaving, onAnimationEnd }: {
  ask: RewindAsk; onPick: (mode: RewindMode) => void; onClose: (focusBack?: boolean) => void;
  leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const { modes, moving, changed } = rewindChoices(ask.preview);
  const restores = moving.filter((f) => f.action === "restore" || f.action === "remove").length;
  const lost = moving.length - restores;

  useEffect(() => { ref.current?.querySelector<HTMLElement>("[data-cancel]")?.focus(); }, []);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(true); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving]);

  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const n = items.length;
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
    items[next]?.focus();
  };

  // Under the button, right edges together; above it when there is no room below.
  const [size, setSize] = useState({ w: MENU_W, h: (modes.length + 3) * MENU_ROW + 40 });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.width && r.height && (r.width !== size.w || r.height !== size.h)) setSize({ w: r.width, h: r.height });
  });
  let top = ask.under.bottom + 4, above = false;
  if (top + size.h > window.innerHeight - MENU_EDGE) { top = ask.under.top - 4 - size.h; above = true; }
  const left = Math.max(MENU_EDGE, Math.min(ask.under.right - size.w, window.innerWidth - MENU_EDGE - size.w));
  top = Math.max(MENU_EDGE, top);

  const single = modes.length === 1;
  return (
    <div
      ref={ref} class={`row-menu rewind-menu${leaving ? " is-leaving" : ""}`} role="menu" aria-label="Rewind to here?"
      style={{ left: `${left}px`, top: `${top}px`, transformOrigin: above ? "100% 100%" : "100% 0", ...(above ? { "--pop-y": "4px" } : {}) }}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown}
    >
      <span class="row-menu-ask">Rewind to here?</span>
      <p class="rewind-note">
        {!ask.preview.tracked
          ? "Only the chat goes back: this message has no file checkpoints."
          : moving.length === 0
            ? "No files changed since this message."
            : `${plural(restores, "file")} ${restores === 1 ? "goes" : "go"} back to how ${restores === 1 ? "it was" : "they were"} before this message.`}
        {lost ? ` ${plural(lost, "file")} cannot be restored.` : ""}
        {ask.preview.incomplete ? " Some changes are too old to restore." : ""}
      </p>
      {changed.length ? (
        <p class="rewind-note rewind-warn">You changed <span class="mono">{names(changed)}</span> since the agent did. Going back loses those changes.</p>
      ) : null}
      {modes.map((m) => (
        <button key={m} type="button" role="menuitem" class={m !== "chat" && changed.length ? "danger" : undefined} onClick={() => onPick(m)}>
          {single ? "Rewind chat" : OPTIONS[m]}
        </button>
      ))}
      <div class="row-menu-sep" role="separator" />
      <button type="button" role="menuitem" data-cancel onClick={() => onClose(true)}>Cancel</button>
    </div>
  );
}

/** The status line after going back: what happened to the chat and the files. */
export function rewindNote(r: RewindResult): string {
  const n = (o: RewindResult["files"][number]["outcome"]) => r.files.filter((f) => f.outcome === o).length;
  const back = n("restored") + n("removed");
  const parts = [r.mode === "files" ? "" : "Rewound."];
  if (r.mode !== "chat" && r.tracked && back) parts.push(`${plural(back, "file")} went back.`);
  if (r.mode !== "chat" && r.tracked && !r.files.length) parts.push("No files changed.");
  if (n("kept")) parts.push(`Kept ${plural(n("kept"), "file")} you changed.`);
  if (n("unavailable") + n("failed")) parts.push(`${plural(n("unavailable") + n("failed"), "file")} could not be restored.`);
  return parts.filter(Boolean).join(" ");
}
