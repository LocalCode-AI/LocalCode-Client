import { signal } from "@preact/signals";
import type { ComponentChildren, JSX } from "preact";
import { keyLabel } from "../keys";
import { sidebarOpen } from "../state/ui";
import { Banners } from "./Banner";
import { inTauri } from "./files";
import { Icon, LogoMark } from "./Icon";

// The window has no system title bar: the sidebar's brand row and each page's header form one
// top row, and on Windows and Linux the app draws the window controls at its right end.

/** Whether the window is maximized, so the middle control shows Restore. */
export const windowMaximized = signal(false);

const isMac = () => /Mac/.test(navigator.platform);

/** The app draws minimize, maximize and close itself (Windows, Linux); macOS keeps its lights. */
export const drawsControls = () => inTauri() && !isMac();

/** `chrome-custom` makes room for the controls, `chrome-mac` for the traffic lights. Call before the first render. */
export function markChrome(): void {
  const root = document.documentElement.classList;
  root.toggle("chrome-custom", drawsControls());
  root.toggle("chrome-mac", inTauri() && isMac());
}

const currentWindow = () => import("@tauri-apps/api/window").then((m) => m.getCurrentWindow());

/** Follows the window's maximized and focus state for the top row; returns the cleanup. */
export function installWindowState(): () => void {
  if (!inTauri()) return () => {};
  let gone = false;
  const stops: Array<() => void> = [];
  const keep = (stop: () => void) => { if (gone) stop(); else stops.push(stop); };
  void currentWindow().then(async (w) => {
    const sync = () => void w.isMaximized().then((m) => { windowMaximized.value = m; });
    // Like a system title bar, the row goes quiet while another window has the focus.
    const focus = (on: boolean) => document.documentElement.classList.toggle("window-blurred", !on);
    // Maximize, restore and snapping all arrive as a resize.
    await Promise.all([w.onResized(sync).then(keep), w.onFocusChanged((e) => focus(e.payload)).then(keep)]);
    if (gone) return;
    sync();
    // A window that opens behind another one starts quiet, before any focus change arrives.
    void w.isFocused().then((on) => { if (!gone) focus(on); });
  });
  return () => {
    gone = true;
    for (const stop of stops.splice(0)) stop();
  };
}

// 10 px glyphs drawn on a 10 px grid with the app's 1.5 stroke.
const GLYPHS = {
  minimize: <path d="M0 5h10" />,
  maximize: <rect x=".75" y=".75" width="8.5" height="8.5" />,
  restore: <><rect x=".75" y="2.75" width="6.5" height="6.5" /><path d="M2.75 2.75v-2h6.5v6.5h-2" /></>,
  close: <path d="M.75.75l8.5 8.5M9.25.75l-8.5 8.5" />,
};

function Glyph({ name }: { name: keyof typeof GLYPHS }): JSX.Element {
  return (
    <svg
      width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="currentColor"
      stroke-width="1.5" stroke-linecap="square" aria-hidden="true" focusable="false"
    >
      {GLYPHS[name]}
    </svg>
  );
}

/** Minimize, maximize or restore, and close; close takes the window's own close path. */
export function WindowControls(): JSX.Element | null {
  if (!drawsControls()) return null;
  const max = windowMaximized.value ? "Restore" : "Maximize";
  return (
    <div class="win-controls">
      <button type="button" class="win-button" aria-label="Minimize" title="Minimize" onClick={() => void currentWindow().then((w) => w.minimize())}>
        <Glyph name="minimize" />
      </button>
      <button type="button" class="win-button" aria-label={max} title={max} onClick={() => void currentWindow().then((w) => w.toggleMaximize())}>
        <Glyph name={windowMaximized.value ? "restore" : "maximize"} />
      </button>
      <button type="button" class="win-button win-close" aria-label="Close" title="Close" onClick={() => void currentWindow().then((w) => w.close())}>
        <Glyph name="close" />
      </button>
    </div>
  );
}

export function ShowSidebar(): JSX.Element {
  return (
    <button type="button" class="icon-button" aria-label="Show sidebar" title={`Show sidebar (${keyLabel("B")})`} onClick={() => (sidebarOpen.value = true)}>
      <Icon name="sidebar" />
    </button>
  );
}

/**
 * A page's part of the top row, then the window's banners in a strip under it. With the sidebar
 * hidden, the row starts with the mark and the toggle. The row itself and its empty parts drag
 * the window (a double click maximizes); buttons and fields never do. With chats side by side
 * only the first column's row has the mark and the banners (`first`), so they show once; a tile in
 * the grid's second row is not part of the top row and drags nothing (`drag`).
 */
export function PageHead({ children, first = true, drag = true }: { children?: ComponentChildren; first?: boolean; drag?: boolean }): JSX.Element {
  return (
    <>
      <header class="chat-head" data-tauri-drag-region={drag || undefined}>
        {!sidebarOpen.value && first ? (
          <>
            <span class="brand head-brand" data-tauri-drag-region="deep"><LogoMark size={18} /></span>
            <ShowSidebar />
          </>
        ) : null}
        {children}
      </header>
      {first ? <Banners /> : null}
    </>
  );
}
