import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { activeId, page, settings } from "./state/app";
import { installShortcuts } from "./keys";
import { sidebarWidth } from "./state/sidebarWidth";
import { addAttachments, focusComposer, paletteOpen, sidebarOpen, statusNote } from "./state/ui";
import { ChatView } from "./ui/ChatView";
import { installChatSwitch } from "./ui/chatSwitch";
import { installSplit } from "./state/split";
import { installOverview } from "./state/overview";
import { installAutomations } from "./state/automations";
import { installUsage } from "./state/usage";
import { installPreview, preview, previewPlace } from "./state/preview";
import { PreviewPanel } from "./ui/Preview";
import { installTerminal } from "./state/terminal";
import { TerminalPanel } from "./ui/Terminal";
import { browserFiles, inTauri, linkBlock } from "./ui/files";
import { skipIntro } from "./ui/Intro";
import { markStarted, rememberMotion, useLeaving, usePageIn } from "./ui/motion";
import { Palette } from "./ui/Palette";
import { Settings } from "./ui/Settings";
import { Sidebar } from "./ui/Sidebar";
import { Skills } from "./ui/Skills";
import { Overview } from "./ui/Overview";
import { Automations } from "./ui/Automations";
import { Usage } from "./ui/Usage";
import { Advent } from "./ui/advent/Advent";
import { ArrangeBar, FloatFrame } from "./ui/Arrange";
import { arranging, layout, snapColumns } from "./state/layout";
import { Snow } from "./ui/Snow";
import { Farewell } from "./ui/Farewell";
import { UpdateDialogHost } from "./ui/UpdateDialog";
import { WhatsNewHost } from "./ui/WhatsNew";
import { installWindowState, PageHead, WindowControls } from "./ui/TitleBar";
import { Tour } from "./ui/Tour";

const PAGE_TITLE: Record<string, string> = { agents: "Agents" };

export function App(): JSX.Element {
  const dragging = useFileDrop();
  useMotionSetting();

  useEffect(installShortcuts, []);
  useEffect(markStarted, []);
  useEffect(installChatSwitch, []);
  useEffect(installSplit, []);
  useEffect(installOverview, []);
  useEffect(installAutomations, []);
  useEffect(installUsage, []);
  useEffect(installPreview, []);
  useEffect(installTerminal, []);
  useEffect(installWindowState, []);
  const palette = useLeaving(paletteOpen.value);
  // Settings is a dialog over the chat, which stays where it was behind it.
  const settingsDialog = useLeaving(page.value === "settings");
  // The preview at the right edge keeps its column while it closes (Preview.tsx).
  const pv = useLeaving(preview.value);
  const pvSide = pv.shown && !previewPlace.value.cover;
  // The window's arrangement (state/layout.ts): docked at a side, or floating in Free mode.
  const l = layout.value;
  const free = l.mode === "free";
  const grid = free ? { columns: "minmax(0, 1fr)", areas: '"main"' } : snapColumns(l, { sidebar: sidebarOpen.value, preview: Boolean(pvSide) });

  return (
    <div
      class={`app${sidebarOpen.value ? "" : " no-sidebar"}${pv.shown ? (pvSide ? " has-preview" : " preview-cover") : ""} layout-${l.mode} side-${l.sidebar} pv-${l.preview}${arranging.value ? " is-arranging" : ""}`}
      style={{
        "--sidebar-w": `${sidebarWidth.value}px`, ...(pvSide ? { "--preview-w": `${previewPlace.value.width}px` } : {}),
        gridTemplateColumns: grid.columns, gridTemplateAreas: grid.areas,
      }}
    >
      {sidebarOpen.value ? (free ? <FloatFrame panel="sidebar"><Sidebar /></FloatFrame> : <Sidebar />) : null}
      <main class="main">
        {page.value === "chat" || page.value === "settings" ? <ChatView />
          : page.value === "skills" ? <Skills />
          : page.value === "overview" ? <Overview />
          : page.value === "automations" ? <Automations />
          : page.value === "usage" ? <Usage />
          : page.value === "advent" ? <Advent />
          : <OtherPage title={PAGE_TITLE[page.value] ?? page.value} />}
        {/* The terminal panel under the chat; its shells keep running on the other pages (Terminal.tsx). */}
        {page.value === "chat" || page.value === "settings" ? <TerminalPanel /> : null}
        {dragging ? <div class="drop-hint" aria-hidden="true"><span>Drop files to attach them</span></div> : null}
      </main>
      {pv.shown ? (free
        ? <FloatFrame panel="preview"><PreviewPanel view={pv.shown} leaving={pv.leaving} onAnimationEnd={pv.onAnimationEnd} /></FloatFrame>
        : <PreviewPanel view={pv.shown} leaving={pv.leaving} onAnimationEnd={pv.onAnimationEnd} />) : null}
      <ArrangeBar />
      {settingsDialog.shown ? <Settings leaving={settingsDialog.leaving} onAnimationEnd={settingsDialog.onAnimationEnd} /> : null}
      <Snow />
      <UpdateDialogHost />
      <WhatsNewHost />
      <Farewell />
      <WindowControls />
      {palette.shown ? <Palette leaving={palette.leaving} onAnimationEnd={palette.onAnimationEnd} /> : null}
      {/* The first start's tour; it waits for the intro, the onboarding and the update's moments. */}
      <Tour />
      {/* Always there, so screen readers hear the note when it appears. */}
      <div class="status-live" role="status" aria-live="polite">{statusNote.value ? <p class="status-note">{statusNote.value}</p> : null}</div>
    </div>
  );
}

/** Agents fills this in later; until then it leads back to the chat. */
function OtherPage({ title }: { title: string }): JSX.Element {
  return (
    <section class={`chat${usePageIn()}`}>
      <PageHead><div class="chat-head-title" data-tauri-drag-region><h1 data-tauri-drag-region>{title}</h1></div></PageHead>
      <div class="empty">
        <button type="button" class="example" onClick={() => (page.value = "chat")}>Back to the chat</button>
      </div>
    </section>
  );
}

/**
 * Body class `no-motion` when the `animations` setting is off; reduced motion is handled in CSS.
 * Until the agent answers, the setting remembered from last time stands (applyMotionPref).
 */
function useMotionSetting(): void {
  const on = settings.value?.settings.find((s) => s.id === "animations")?.on;
  useEffect(() => {
    if (on === undefined) return;
    document.body.classList.toggle("no-motion", !on);
    rememberMotion(on);
    if (!on) skipIntro();
  }, [on]);
}

/** Files dropped anywhere on the window go with the next message of the open chat. */
function useFileDrop(): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const take = (blocks: Parameters<typeof addAttachments>[0]) => {
      if (!activeId.value || page.value !== "chat") return;
      addAttachments(blocks);
      focusComposer.value++;
    };
    if (inTauri()) {
      // The webview takes native file drops itself and hands over paths.
      let stop: (() => void) | undefined;
      let gone = false;
      void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === "enter" || p.type === "over") setDragging(true);
          else if (p.type === "leave") setDragging(false);
          else if (p.type === "drop") { setDragging(false); take(p.paths.map(linkBlock)); }
        }),
      ).then((un) => { if (gone) un(); else stop = un; });
      return () => { gone = true; stop?.(); };
    }
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void browserFiles([...(e.dataTransfer?.files ?? [])]).then(take);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return dragging;
}
