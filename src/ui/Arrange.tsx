import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { arranging, dock, layout, moveFloat, resetLayout, setLayout, type Box, type LayoutMode, type PanelId, type Side } from "../state/layout";
import { Icon } from "./Icon";
import { useLeaving } from "./motion";
import { Segments } from "./Segments";

// Arranging the window (state/layout.ts). A bar on top says how: Snap or Free, Reset, Done.
// Snap: drag Sidebar or Preview from the bar onto the left or the right zone, and it rests there.
// Free: each panel floats with a grip on top to move it and a corner to size it.

const NAME: Record<PanelId, string> = { sidebar: "Sidebar", preview: "Preview" };
const MODE_LABEL: Record<LayoutMode, string> = { snap: "Snap", free: "Free" };

export function ArrangeBar(): JSX.Element | null {
  const bar = useLeaving(arranging.value);
  const [drag, setDrag] = useState<{ panel: PanelId; x: number; y: number } | null>(null);
  const l = layout.value;
  useEffect(() => {
    if (!arranging.value) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); arranging.value = false; } };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [arranging.value]);
  if (!bar.shown) return null;

  const zone = (x: number): Side | null => (x < window.innerWidth * 0.33 ? "left" : x > window.innerWidth * 0.67 ? "right" : null);
  const grab = (panel: PanelId) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setDrag({ panel, x: e.clientX, y: e.clientY });
    const move = (m: PointerEvent) => setDrag({ panel, x: m.clientX, y: m.clientY });
    const up = (m: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const side = zone(m.clientX);
      if (side) dock(panel, side);
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const over = drag ? zone(drag.x) : null;

  return (
    <div class={`arrange${bar.leaving ? " is-leaving" : ""}`} onAnimationEnd={bar.onAnimationEnd}>
      {l.mode === "snap" ? (
        <>
          <div class={`arrange-zone is-left${over === "left" ? " is-over" : ""}${drag ? " is-live" : ""}`} aria-hidden="true"><span>Left</span></div>
          <div class={`arrange-zone is-right${over === "right" ? " is-over" : ""}${drag ? " is-live" : ""}`} aria-hidden="true"><span>Right</span></div>
        </>
      ) : null}
      <div class="arrange-bar" role="toolbar" aria-label="Arrange the window">
        <span class="arrange-title">Arrange the window</span>
        <span id="arrange-mode" class="micro">MODE</span>
        <Segments choices={["snap", "free"]} cur={l.mode} labelId="arrange-mode" labelOf={(c) => MODE_LABEL[c as LayoutMode]} pick={(c) => setLayout({ mode: c as LayoutMode })} />
        {l.mode === "snap" ? (
          <span class="arrange-chips">
            {(["sidebar", "preview"] as PanelId[]).map((p) => (
              <span key={p} class="arrange-chip" onPointerDown={grab(p)} title={`Drag ${NAME[p]} to the left or the right`}>
                <span class="arrange-dots" aria-hidden="true" />{NAME[p]}<span class="arrange-where">{l[p]}</span>
                <span class="arrange-keys">
                  <button type="button" aria-label={`${NAME[p]} on the left`} aria-pressed={l[p] === "left"} onClick={() => dock(p, "left")}><Icon name="back" size={12} /></button>
                  <button type="button" aria-label={`${NAME[p]} on the right`} aria-pressed={l[p] === "right"} onClick={() => dock(p, "right")}><Icon name="forward" size={12} /></button>
                </span>
              </span>
            ))}
          </span>
        ) : <span class="arrange-hint">Move a panel by its bar, size it at its corner.</span>}
        <button type="button" class="button-quiet" onClick={resetLayout}>Reset</button>
        <button type="button" class="button-primary" onClick={() => (arranging.value = false)}>Done</button>
      </div>
      {drag ? <div class="arrange-ghost" style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 12}px)` }}>{NAME[drag.panel]}</div> : null}
    </div>
  );
}

/** A panel floating in Free mode: a grip to move it, a corner to size it, in front when touched. */
export function FloatFrame({ panel, children }: { panel: PanelId; children: ComponentChildren }): JSX.Element {
  const l = layout.value;
  const b = l.float[panel];
  const [live, setLive] = useState<Box | null>(null);
  const box = live ?? b;
  const track = (how: "move" | "size") => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, from = { ...b };
    let last = from;
    document.documentElement.classList.add("is-resizing");
    const move = (m: PointerEvent) => {
      const dx = m.clientX - sx, dy = m.clientY - sy;
      last = how === "move" ? { ...from, x: from.x + dx, y: from.y + dy } : { ...from, w: from.w + dx, h: from.h + dy };
      setLive(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.documentElement.classList.remove("is-resizing");
      setLive(null);
      moveFloat(panel, last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div class={`float-frame is-${panel}${l.front === panel ? " is-front" : ""}`}
      style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}
      onPointerDown={() => { if (l.front !== panel) setLayout({ front: panel }); }}>
      <div class="float-grip" onPointerDown={track("move")} title={`Move ${NAME[panel]}`}><span class="arrange-dots" aria-hidden="true" /></div>
      <div class="float-body">{children}</div>
      <div class="float-corner" onPointerDown={track("size")} title={`Size ${NAME[panel]}`} aria-hidden="true" />
    </div>
  );
}
