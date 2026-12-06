import { layout } from "../state/layout";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { chatJobs } from "../state/jobs";
import { chats } from "../state/app";
import {
  closePreview, DEVICE_WIDTH, goTo, jobAddress, openPreview, PREVIEW_DEFAULT_PX, PREVIEW_MAX_PX, PREVIEW_MIN_PX, previewPlace,
  previewSize, previewWidth, reloadPreview, setPreviewWidth, SIZE_LABEL, type PreviewSize, type PreviewView,
} from "../state/preview";
import { Ghost } from "./Empty";
import { Icon } from "./Icon";
import { Markdown, openLink } from "./Markdown";
import { motionEase, motionMs, motionOff } from "./motion";
import { MenuButton, type PickItem } from "./Picker";

const SIZES: PreviewSize[] = ["phone", "tablet", "wide"];
// Room around a phone or a tablet in the stage.
const STAGE_PAD = 16;
const KEY_STEP = 16;
const KEY_STEP_BIG = 64;

/**
 * The frame's rights: its scripts and forms run as in a browser tab, on the page's own origin (a
 * dev server needs its storage and its module requests). Nothing else: no navigating the app's
 * window, no new windows or tabs, no downloads. Its origin is never the app's (previewAddress
 * refuses that), so the page cannot reach into the app, and the app's commands answer only the
 * app's own page.
 */
export const FRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-modals";

/**
 * The preview at the window's right edge: an address bar with back, on, reload and the system
 * browser, a size (Phone, Tablet, Wide), and the page in a sandboxed frame; a Markdown file is
 * drawn by the app itself.
 */
export function PreviewPanel({ view, leaving, onAnimationEnd }: { view: PreviewView; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void }): JSX.Element {
  const cover = previewPlace.value.cover;
  const stopped = jobStopped(view);
  const nav = useFrameHistory(view.load);
  return (
    <aside
      class={`preview${leaving ? " is-leaving" : ""}${cover ? " is-cover" : ""}`} aria-label="Preview"
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd}
    >
      {cover ? null : <PreviewEdge />}
      <header class="preview-head" data-tauri-drag-region>
        <span class="preview-title" data-tauri-drag-region>Preview</span>
        <button type="button" class="icon-button preview-close" aria-label="Close preview" title="Close preview" onClick={closePreview}>
          <Icon name="x" />
        </button>
      </header>
      <AddressBar view={view} nav={nav} />
      {view.error ? <p class="preview-note is-error" role="alert">{view.error}</p> : null}
      {!view.error && stopped ? <p class="preview-note" role="status">The command that served this page has stopped.</p> : null}
      <Stage view={view} onLoad={nav.loaded} />
    </aside>
  );
}

/** Whether the background command the page came from ended since. */
function jobStopped(view: PreviewView): boolean {
  const j = view.source.kind === "address" ? view.source.job : undefined;
  if (!j) return false;
  const job = chatJobs.value.get(j.chatId)?.find((x) => x.id === j.jobId);
  return !!job && job.state !== "running";
}

/** How far the frame's own pages go back and on (see useFrameHistory). */
interface Steps { back: boolean; forward: boolean; goBack: () => void; goForward: () => void; loaded: () => void }

// The frame's pages share the window's history (the browser's joint session history), and only the
// frame ever adds to it: the app itself never navigates. So the window's back and forward step
// through the frame's pages, and the entries added since the frame came are the frame's own.
const steps = { base: 0, length: 0, ahead: 0, listeners: new Set<() => void>() };
const changed = () => { for (const f of steps.listeners) f(); };

/** Back and on through the frame's pages, from when it (re)loaded. */
function useFrameHistory(load: number): Steps {
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    steps.base = history.length;
    steps.length = history.length;
    steps.ahead = 0;
    changed();
  }, [load]);
  useEffect(() => {
    const f = () => redraw((n) => n + 1);
    steps.listeners.add(f);
    // A page that changes its address by itself (a single-page app's links) fires no event out here.
    const t = setInterval(() => {
      if (history.length !== steps.length) { steps.length = history.length; steps.ahead = 0; f(); }
    }, 1000);
    return () => { steps.listeners.delete(f); clearInterval(t); };
  }, []);
  const added = history.length - steps.base;
  return {
    back: added - steps.ahead > 0,
    forward: steps.ahead > 0,
    goBack: () => { if (added - steps.ahead > 0) { steps.ahead++; changed(); history.back(); } },
    goForward: () => { if (steps.ahead > 0) { steps.ahead--; changed(); history.forward(); } },
    // A new page after going back drops what lay ahead.
    loaded: () => { if (history.length !== steps.length) { steps.length = history.length; steps.ahead = 0; } changed(); },
  };
}

function AddressBar({ view, nav }: { view: PreviewView; nav: Steps }): JSX.Element {
  const [text, setText] = useState(view.label);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const isFile = view.source.kind === "file";
  // A new address (or file) shows its own text.
  useEffect(() => { setText(view.label); setProblem(null); }, [view.label, view.load]);
  // Opened empty: ready for an address.
  useEffect(() => { if (!view.label) input.current?.focus(); }, []);
  const size = previewSize.value;
  const sizeItems: PickItem[] = SIZES.map((s) => ({
    id: s, label: SIZE_LABEL[s], hint: s === "wide" ? "Fills the panel" : `${DEVICE_WIDTH[s]} px wide`, checked: s === size,
  }));
  const [sizeOpen, setSizeOpen] = useState(false);
  const external = view.source.kind === "address" ? (view.source.url || null) : view.frame;
  const submit = (e: Event) => {
    e.preventDefault();
    const why = goTo(text);
    setProblem(why);
  };
  return (
    <div class="preview-bar">
      <button type="button" class="icon-button" aria-label="Back" title="Back" disabled={!view.frame || !nav.back} onClick={nav.goBack}><Icon name="back" /></button>
      <button type="button" class="icon-button" aria-label="Forward" title="Forward" disabled={!view.frame || !nav.forward} onClick={nav.goForward}><Icon name="forward" /></button>
      <button type="button" class="icon-button" aria-label="Reload" title="Reload" disabled={!view.frame && !view.markdown} onClick={reloadPreview}><Icon name="retry" /></button>
      <form class={`preview-address${problem ? " is-wrong" : ""}`} onSubmit={submit} role="search" aria-label="Preview address">
        <input
          ref={input} type="text" value={text} spellcheck={false} autocomplete="off" aria-label="Address"
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? "preview-problem" : undefined}
          placeholder="Address, such as localhost:5173" readOnly={isFile} title={isFile ? "A file of the chat's folder" : undefined}
          onFocus={(e) => (e.target as HTMLInputElement).select()}
          onInput={(e) => { setText((e.target as HTMLInputElement).value); setProblem(null); }}
          onKeyDown={(e) => { if (e.key === "Escape" && text !== view.label) { e.preventDefault(); setText(view.label); setProblem(null); } }}
        />
      </form>
      {view.markdown !== undefined ? null : <MenuButton
        open={sizeOpen} setOpen={setSizeOpen} items={sizeItems} onPick={(it) => { previewSize.value = it.id as PreviewSize; }}
        label={`Size: ${SIZE_LABEL[size]}`} title="Size" class="preview-size" place="below-right"
      >
        {SIZE_LABEL[size]}
      </MenuButton>}
      <button
        type="button" class="icon-button" aria-label="Open in your browser" title="Open in your browser"
        disabled={!external} onClick={() => external && openLink(external)}
      >
        <Icon name="external" />
      </button>
      {problem ? <p id="preview-problem" class="preview-problem" role="alert">{problem}</p> : null}
    </div>
  );
}

/** The page at the size picked: wide fills the panel, a phone or tablet keeps its width and scales down to fit. */
function Stage({ view, onLoad }: { view: PreviewView; onLoad: () => void }): JSX.Element {
  const stage = useRef<HTMLDivElement>(null);
  const device = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const size = previewSize.value;
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view.frame !== null]);
  // A new size settles in from a little smaller, so the change reads as the same page.
  const firstSize = useRef(true);
  useLayoutEffect(() => {
    if (firstSize.current) { firstSize.current = false; return; }
    const el = device.current;
    if (!el || motionOff() || typeof el.animate !== "function") return;
    el.animate([{ opacity: 0.5, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], { duration: motionMs("--dur-3"), easing: motionEase("--spring") });
  }, [size]);

  if (view.markdown !== undefined) {
    return (
      <div class="preview-stage is-doc" ref={stage}>
        <article class="preview-doc" aria-label={view.label}><Markdown text={view.markdown} /></article>
      </div>
    );
  }
  if (!view.frame) return <div class="preview-stage" ref={stage}>{view.error || view.source.kind === "file" ? null : <PreviewEmpty />}</div>;

  const fit = deviceFit(size, box.w, box.h);
  return (
    <div class={`preview-stage is-${size}`} ref={stage}>
      <div class="preview-device" ref={device}>
        <div class="preview-screen" style={fit ? { width: `${fit.width}px`, height: `${fit.height}px`, transform: fit.scale < 1 ? `scale(${fit.scale})` : undefined } : undefined}>
          <iframe
            key={view.load} class="preview-frame" src={view.frame} title={`Preview: ${view.label}`}
            sandbox={FRAME_SANDBOX} referrerpolicy="no-referrer" onLoad={onLoad}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * A phone's or tablet's screen in a stage `w` by `h`: its own width, scaled down when the stage is
 * narrower, and as tall as the stage. Null for wide, which simply fills the stage.
 */
export function deviceFit(size: PreviewSize, w: number, h: number): { width: number; height: number; scale: number } | null {
  if (size === "wide" || w <= 0 || h <= 0) return null;
  const width = DEVICE_WIDTH[size];
  const scale = Math.min(1, Math.max(0.1, (w - 2 * STAGE_PAD) / width));
  return { width, height: Math.max(0, Math.round((h - 2 * STAGE_PAD) / scale)), scale };
}

/** Nothing to show yet: what the preview is for, and the dev servers that run now, to open. */
function PreviewEmpty(): JSX.Element {
  const running: Array<{ chatId: string; jobId: string; url: string; command: string; chat: string }> = [];
  for (const [chatId, list] of chatJobs.value) {
    for (const j of list) {
      const url = jobAddress(j, null);
      if (url && !running.some((r) => r.url === url)) {
        running.push({ chatId, jobId: j.id, url, command: j.command, chat: chats.value.find((c) => c.id === chatId)?.title ?? "" });
      }
    }
  }
  return (
    <div class="empty preview-empty">
      <Ghost word="Preview" />
      <p class="empty-line">{running.length ? "A web app on this computer, beside your chats. These run now:" : "A web app on this computer, beside your chats. Type its address above."}</p>
      {running.length ? (
        <div class="empty-examples">
          {running.slice(0, 4).map((r) => (
            <button
              key={r.url} type="button" class="example example-icon" title={`${r.command}${r.chat ? `, in ${r.chat}` : ""}`}
              onClick={() => void openPreview({ kind: "address", url: r.url, job: { chatId: r.chatId, jobId: r.jobId } })}
            >
              <Icon name="preview" /> {r.url}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The panel's left edge, to make it wider or narrower: drag it, or focus it and use the arrow keys
 * (Shift for bigger steps); a double click brings back the usual width. Like the sidebar's edge.
 */
function PreviewEdge(): JSX.Element {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const start = e.clientX;
    const from = previewPlace.value.width;
    let wants = from;
    setDragging(true);
    document.documentElement.classList.add("is-resizing");
    // Docked at the left (state/layout.ts), the edge is at its right: dragging right makes it wider.
    const flip = layout.peek().mode === "snap" && layout.peek().preview === "left" ? -1 : 1;
    const drag = (m: PointerEvent) => { wants = from - (m.clientX - start) * flip; setPreviewWidth(wants, false); };
    const end = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      document.documentElement.classList.remove("is-resizing");
      setDragging(false);
      setPreviewWidth(wants);
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP;
    // The edge is on the panel's left: left makes it wider.
    if (e.key === "ArrowLeft") setPreviewWidth(previewWidth.value + step);
    else if (e.key === "ArrowRight") setPreviewWidth(previewWidth.value - step);
    else if (e.key === "Home") setPreviewWidth(PREVIEW_MIN_PX);
    else if (e.key === "End") setPreviewWidth(PREVIEW_MAX_PX);
    else return;
    e.preventDefault();
  };
  return (
    <div
      class={`preview-edge${dragging ? " is-dragging" : ""}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Resize preview" title="Drag to resize, double click for the usual width"
      aria-valuemin={PREVIEW_MIN_PX} aria-valuemax={PREVIEW_MAX_PX} aria-valuenow={previewPlace.value.width}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDblClick={() => setPreviewWidth(PREVIEW_DEFAULT_PX)}
    />
  );
}
