import { useComputed } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChatKind, ChatSummary } from "../acp/types";
import { activeId, chats, chatState, deleteChat, openChat, page, renameChat } from "../state/app";
import type { ChatState } from "../state/chat";
import { areaGroups, chatKind } from "../state/group";
import { openSkills } from "../state/skills";
import { area, paletteOpen, sidebarOpen } from "../state/ui";
import { keyLabel } from "../keys";
import { startNewChat, switchArea } from "./actions";
import { AgentPanel, AgentsGroup } from "./Agents";
import { flip, slide, takeOver } from "./flip";
import { Icon, LogoMark } from "./Icon";
import { motionEase, motionMs, motionOff, motionPx, useLeaving } from "./motion";
import { Segments } from "./Segments";
import { useChatField } from "./useChat";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export function relativeTime(t: number, now = Date.now()): string {
  const d = Math.max(0, now - t);
  if (d < MIN) return "now";
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  if (d < 7 * DAY) return `${Math.floor(d / DAY)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

interface Menu { id: string; x: number; y: number }

const AREAS: ChatKind[] = ["chat", "code"];
const areaLabel = (a: string) => (a === "chat" ? "Chat" : "Code");

/** The most pressing state among an area's chats: one waiting for an answer before one that works. */
function areaStatus(kind: ChatKind): "waiting" | "running" | null {
  let out: "running" | null = null;
  for (const c of chats.value) {
    if (chatKind(c) !== kind) continue;
    const s = rowStatus(chatState(c.id).value);
    if (s === "waiting") return s;
    if (s) out = s;
  }
  return out;
}

export function Sidebar(): JSX.Element {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const list = q ? chats.value.filter((c) => c.title.toLowerCase().includes(q)) : chats.value;
  const groups = areaGroups(list, area.value);
  const rowMenu = useLeaving(menu);
  const { nav, fresh, indicator } = useListMotion(q, activeId.value && page.value === "chat" ? activeId.value : null, area.value);
  const other: ChatKind = area.value === "chat" ? "code" : "chat";
  // A chat that works or waits in the area not on screen shows on that area's segment, since its
  // row is not in the list. Computed, so a streamed chunk re-renders nothing unless the state changes.
  const elsewhere = useComputed(() => areaStatus(area.value === "chat" ? "code" : "chat"));
  const mark = (c: string) => {
    const s = c !== area.value ? elsewhere.value : null;
    if (!s) return null;
    return <span class={`dot dot-${s}`} role="img" aria-label={`A chat in ${areaLabel(c)} ${s === "waiting" ? "is waiting for your answer" : "is working"}`} />;
  };
  // Matches the search finds in the other area, which the list does not show.
  const matchesThere = q ? list.filter((c) => chatKind(c) === other).length : 0;
  const agentsBox = useRef<HTMLDivElement>(null);
  useSpotlight(nav);
  useSpotlight(agentsBox);

  return (
    <aside class="sidebar" aria-label="Chats">
      {/* The left end of the window's top row: it drags the window, its buttons do not. */}
      <div class="side-top" data-tauri-drag-region>
        <span class="brand" data-tauri-drag-region="deep"><LogoMark size={18} /><span>LocalCode</span></span>
        <div class="side-top-tools" data-tauri-drag-region>
          <button type="button" class="icon-button" aria-label="Search" title={`Search (${keyLabel("K")})`} onClick={() => (paletteOpen.value = true)}>
            <Icon name="search" />
          </button>
          <button type="button" class="icon-button" aria-label="Hide sidebar" title={`Hide sidebar (${keyLabel("B")})`} onClick={() => (sidebarOpen.value = false)}>
            <Icon name="sidebar" />
          </button>
        </div>
      </div>

      {/* Two rooms, one above the other: quick chats, and the project chats below them. */}
      <div class="area-switch">
        <span id="area-label" class="sr-only">Area</span>
        <Segments choices={AREAS} cur={area.value} labelId="area-label" pick={(a) => switchArea(a as ChatKind)} labelOf={areaLabel} mark={mark} />
      </div>

      <div class="side-actions">
        <button type="button" class="side-action" title={`New chat (${keyLabel("N")})`} onClick={() => void startNewChat()}>
          <Icon name="plus" /><span>New chat</span>
        </button>
        <label class="side-search">
          <Icon name="search" />
          <input
            type="search" placeholder="Search chats" aria-label="Search chats" value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }}
          />
        </label>
      </div>

      <nav class="side-list" ref={nav}>
        <span class="side-indicator is-hidden" ref={indicator} aria-hidden="true" />
        {groups.map((g) => (
          <section key={g.key} class="side-group">
            <h2 class="side-group-name" title={g.title}>{g.name}</h2>
            {g.chats.map((c) => (
              <RowWrap key={c.id} id={c.id} grow={fresh(c.id)}>
                <ChatRow
                  chat={c} renaming={renaming === c.id} onRenamed={() => setRenaming(null)}
                  onMenu={(x, y) => setMenu({ id: c.id, x, y })}
                />
              </RowWrap>
            ))}
          </section>
        ))}
        {q && groups.length === 0 ? <p class="side-none">No chats match "{query.trim()}".</p> : null}
        {matchesThere ? (
          <button type="button" class="side-elsewhere" onClick={() => switchArea(other)}>
            {`${matchesThere} ${matchesThere === 1 ? "match" : "matches"} in ${areaLabel(other)}`}
          </button>
        ) : null}
      </nav>

      {/* The other agents on this computer, the same in both areas; empty while the hub is off. */}
      <div class="side-agents-box" ref={agentsBox}><AgentsGroup /></div>

      <div class="side-bottom">
        <button
          type="button" class={`side-action${page.value === "skills" ? " is-active" : ""}`}
          onClick={() => openSkills()}
        >
          <Icon name="skill" /><span>Skills</span>
        </button>
        <button
          type="button" class={`side-action${page.value === "settings" ? " is-active" : ""}`}
          title={`Settings (${keyLabel(",")})`} onClick={() => (page.value = "settings")}
        >
          <Icon name="gear" /><span>Settings</span>
        </button>
      </div>

      {rowMenu.shown ? (
        <RowMenu
          menu={rowMenu.shown} onClose={() => setMenu(null)} leaving={rowMenu.leaving} onAnimationEnd={rowMenu.onAnimationEnd}
          onRename={() => { setRenaming(rowMenu.shown!.id); setMenu(null); }}
          onDelete={() => { void deleteChat(rowMenu.shown!.id); setMenu(null); }}
        />
      ) : null}
      <AgentPanel />
    </aside>
  );
}

/**
 * The list's motion: a new chat's row grows in, a chat that moves (newest first) slides to its place,
 * and the active row's background is one indicator that slides between rows. The other area's list
 * comes in from the side it lies on (Code below Chat), with the indicator already on its row.
 */
function useListMotion(query: string, active: string | null, shown: ChatKind) {
  const nav = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const known = useRef<Set<string> | null>(null);
  const places = useRef(new Map<string, number>());
  const lastQuery = useRef(query);
  const lastActive = useRef<{ id: string; y: number } | null>(null);
  const lastArea = useRef(shown);
  const all = chats.value.map((c) => c.id);
  // Rows for chats that did not exist at the last render; filtered rows coming back are not new.
  const added = known.current ? all.filter((id) => !known.current!.has(id)) : [];

  useLayoutEffect(() => {
    known.current = new Set(all);
    const list = nav.current, dot = indicator.current;
    if (!list || !dot) return;
    const rows = new Map<string, HTMLElement>();
    for (const el of list.querySelectorAll<HTMLElement>(".side-row-wrap")) rows.set(el.dataset.id!, el);
    const switched = shown !== lastArea.current;
    lastArea.current = shown;
    // A new row pushes the others down by growing; sliding them as well would move them twice.
    const animate = query === lastQuery.current && added.length === 0 && !switched;
    lastQuery.current = query;
    const was = places.current;
    places.current = flip(rows, was, animate);
    if (switched && !motionOff() && typeof list.animate === "function") {
      list.animate(
        [{ opacity: 0, transform: `translateY(${(shown === "code" ? 1 : -1) * motionPx("--rise-3")}px)` }, { opacity: 1, transform: "none" }],
        { duration: motionMs("--dur-3"), easing: motionEase("--spring") },
      );
    }

    const row = active ? rows.get(active) : undefined;
    // In the other area's list the indicator does not glide over from a row of this one.
    if (switched && lastActive.current) { takeOver(dot, lastActive.current.y); lastActive.current = null; }
    const last = lastActive.current;
    if (!row) { takeOver(dot, last?.y ?? 0); dot.classList.add("is-hidden"); lastActive.current = null; return; }
    const y = row.offsetTop;
    const at = `translateY(${y}px)`;
    dot.classList.remove("is-hidden");
    // Same chat, same place (any other render of the list): a glide on its way there runs on.
    if (last && last.id === active && last.y === y) return;
    // Where the indicator is seen now (a glide may be running): the next one starts there.
    const seenY = last ? last.y + takeOver(dot, last.y) : 0;
    dot.style.transform = at;
    const prev = last ? { ...last, y: seenY } : null;
    lastActive.current = { id: active!, y };
    if (motionOff() || typeof dot.animate !== "function") return;
    // A new chat's row is still growing in: the background grows with it instead of covering the row below.
    if (added.includes(active!)) {
      dot.animate(
        [{ transform: `translateY(${y}px) scaleY(0)` }, { transform: `translateY(${y}px)` }],
        { duration: motionMs("--dur-3"), easing: motionEase("--spring") },
      );
      return;
    }
    if (!prev || prev.y === y) return;
    // The same chat moving with the list slides like its row; another chat picked glides over on
    // the chat switch's clock (chatSwitch.ts): it starts as the old transcript lifts away and lands
    // as the new one's turns come in.
    const same = prev.id === active && animate && was.get(active!) !== undefined;
    // Relative to its own place (the inline translateY), so it glides between the rows, not from the top.
    slide(dot, prev.y - y, same
      ? { duration: motionMs("--dur-3"), easing: motionEase("--spring") }
      : { duration: motionMs("--dur-4"), easing: motionEase("--ease-in-out") }, at);
  });

  return { nav, indicator, fresh: (id: string) => added.includes(id) };
}

/**
 * The soft light in a hovered row follows the pointer: its place goes to the row as --sx and --sy,
 * at most once a frame, and only while the pointer moves (nothing runs when it rests or leaves).
 */
function useSpotlight(nav: { current: HTMLElement | null }): void {
  useEffect(() => {
    const list = nav.current;
    if (!list) return;
    let raf = 0, x = 0, y = 0;
    let row: HTMLElement | null = null;
    const place = () => {
      raf = 0;
      if (!row?.isConnected) return;
      const r = row.getBoundingClientRect();
      row.style.setProperty("--sx", `${Math.round(x - r.left)}px`);
      row.style.setProperty("--sy", `${Math.round(y - r.top)}px`);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      row = (e.target as Element).closest<HTMLElement>(".side-row");
      if (!row) return;
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(place);
    };
    list.addEventListener("pointermove", move, { passive: true });
    return () => { list.removeEventListener("pointermove", move); cancelAnimationFrame(raf); };
  }, []);
}

/** Holds a row; a new one grows in (grid rows), then drops the class so nothing clips its focus ring. */
function RowWrap({ id, grow, children }: { id: string; grow: boolean; children: JSX.Element }): JSX.Element {
  const [growing, setGrowing] = useState(grow);
  const wrap = useRef<HTMLDivElement>(null);
  // Ended or cut short (motion turned off, the row hidden): either way it is at its full height.
  useEffect(() => {
    const el = wrap.current;
    if (!el || !growing) return;
    const done = (e: Event) => { if (e.target === el) setGrowing(false); };
    el.addEventListener("animationend", done);
    el.addEventListener("animationcancel", done);
    return () => { el.removeEventListener("animationend", done); el.removeEventListener("animationcancel", done); };
  }, [growing]);
  return (
    <div ref={wrap} class={`side-row-wrap${growing ? " side-row-new" : ""}`} data-id={id}>
      <div>{children}</div>
    </div>
  );
}

// The row's dot; a streamed chunk changes neither, so the row stays as it is while a chat streams.
const rowStatus = (s: ChatState) => (s.permission ? "waiting" : s.running ? "running" : null);

function ChatRow({ chat, renaming, onRenamed, onMenu }: {
  chat: ChatSummary; renaming: boolean; onRenamed: () => void; onMenu: (x: number, y: number) => void;
}): JSX.Element {
  const status = useChatField(chat.id, rowStatus);
  const active = activeId.value === chat.id && page.value === "chat";

  if (renaming) return <RenameInput class="side-row is-editing" value={chat.title} onDone={(t) => { if (t) void renameChat(chat.id, t); onRenamed(); }} />;

  return (
    <button
      type="button" class={`side-row${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined}
      title={chat.title}
      onClick={() => void openChat(chat.id)}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }}
    >
      <span class="side-row-title">{chat.title}</span>
      {status ? (
        <span class={`dot dot-${status}`} role="img" aria-label={status === "waiting" ? "Waiting for your answer" : "Working"} />
      ) : (
        <span class="side-row-time">{relativeTime(chat.updatedAt)}</span>
      )}
    </button>
  );
}

/** Inline title editor: Enter saves, Escape or an unchanged title keeps the old one. */
export function RenameInput({ value, onDone, class: cls }: { value: string; onDone: (title: string | null) => void; class?: string }): JSX.Element {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (t: string | null) => {
    if (done.current) return;
    done.current = true;
    const next = t?.trim();
    onDone(next && next !== value ? next : null);
  };
  return (
    <input
      ref={ref} class={`rename-input ${cls ?? ""}`} aria-label="Chat title" defaultValue={value} maxLength={120}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function RowMenu({ menu, onClose, onRename, onDelete, leaving, onAnimationEnd }: {
  menu: Menu; onClose: () => void; onRename: () => void; onDelete: () => void; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Deleting removes the chat for good, so it takes a second, explicit click.
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    // The question starts on Cancel, so Enter alone never deletes.
    const buttons = ref.current?.querySelectorAll<HTMLElement>("button");
    buttons?.[confirming ? buttons.length - 1 : 0]?.focus();
  }, [confirming]);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving]);
  // Keep the menu inside the window.
  const x = Math.min(menu.x, window.innerWidth - 168);
  const y = Math.min(menu.y, window.innerHeight - 112);
  return (
    <div
      ref={ref} class={`row-menu${leaving ? " is-leaving" : ""}`} role="menu" style={{ left: `${x}px`, top: `${y}px` }}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd}
    >
      {confirming ? (
        <>
          <p class="row-menu-question">Delete chat?</p>
          <button type="button" role="menuitem" class="danger" onClick={onDelete}>Delete</button>
          <button type="button" role="menuitem" onClick={() => setConfirming(false)}>Cancel</button>
        </>
      ) : (
        <>
          <button type="button" role="menuitem" onClick={onRename}>Rename</button>
          <button type="button" role="menuitem" class="danger" onClick={() => setConfirming(true)}>Delete</button>
        </>
      )}
    </div>
  );
}
