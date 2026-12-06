import { useComputed } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentKind, Area, ChatSummary } from "../acp/types";
import { activeId, agentKinds, chats, chatState, deleteChat, openChat, page, renameChat } from "../state/app";
import type { ChatState } from "../state/chat";
import { AGENT_ORDER, areaGroups, chatArea, splitPinned, type ChatGroup } from "../state/group";
// The pin goes with the chat: pins.ts drops pins of chats no longer listed.
import { isPinned, pinned, togglePin } from "../state/pins";
import { openSkills } from "../state/skills";
import { toggleOverview } from "../state/overview";
import { toggleAutomations } from "../state/automations";
import { adventSeason, doorWaiting, toggleAdvent } from "../state/advent";
import { foldedAgents, toggleAgentFold } from "../state/collapsedAgents";
import { SidebarEdge } from "./SidebarEdge";
import { area, paletteOpen, showNote, sidebarOpen } from "../state/ui";
import { commandKey, keyLabel } from "../keys";
import { canOpenBeside, openBeside, shown } from "../state/split";
import { ChatDragLayer, consumeDragClick, pressRow } from "./splitDrag";
import { AREA_ORDER, copyText, exportChat, startAgentChat, startNewChat, switchArea } from "./actions";
import { AgentPanel, AgentsGroup } from "./Agents";
import { flip, slide, takeOver } from "./flip";
import { Icon, LogoMark } from "./Icon";
import { Collapse, motionEase, motionMs, motionOff, motionPx, useLeaving } from "./motion";
import { Segments } from "./Segments";
import { externalSessions, unopened } from "../state/external";
import { TerminalSessions } from "./TerminalSessions";
import { canFork, forkChat } from "../state/fork";
import { useChatField } from "./useChat";
import { nestThreads } from "../state/threads";
import { useContentSearch } from "../state/search";
import { messageHits, SidebarHits } from "./SearchHits";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export function relativeTime(t: number, now = Date.now()): string {
  const d = Math.max(0, now - t);
  if (d < MIN) return "now";
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  if (d < 7 * DAY) return `${Math.floor(d / DAY)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * A chat's row menu: at the pointer (right-click), or hanging under the row's more button, its
 * right edge on the button's (`under`, the button's box).
 */
interface MenuAt { x: number; y: number; under?: { top: number; bottom: number; right: number } }
interface Menu extends MenuAt { chat: ChatSummary }

const AREA_LABEL: Record<Area, string> = { chat: "Chat", code: "Code", agents: "Agents" };
const areaLabel = (a: string) => AREA_LABEL[a as Area] ?? a;

/** The most pressing state among an area's chats: one waiting for an answer before one that works. */
function areaStatus(which: Area): "waiting" | "running" | null {
  let out: "running" | null = null;
  for (const c of chats.value) {
    if (chatArea(c) !== which) continue;
    const s = rowStatus(chatState(c.id).value);
    if (s === "waiting") return s;
    if (s) out = s;
  }
  return out;
}

/**
 * Marks the chat list while more of it lies below what shows: its last rows then fade out above
 * the parts under it (other agents, Overview, Settings), so the list reads as one that goes on.
 */
function useMoreBelow(ref: { current: HTMLElement | null }): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => el.classList.toggle("is-more-below", el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
    ro?.observe(el);
    const mo = typeof MutationObserver === "function" ? new MutationObserver(check) : null;
    mo?.observe(el, { childList: true, subtree: true });
    return () => { el.removeEventListener("scroll", check); ro?.disconnect(); mo?.disconnect(); };
  }, []);
}

export function Sidebar(): JSX.Element {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const list = q ? chats.value.filter((c) => c.title.toLowerCase().includes(q)) : chats.value;
  // The words inside the chats too, found by the agent (state/search.ts), shown under the titles.
  const found = useContentSearch(query, 20);
  // In Agents every agent has its heading, with its new chat button, until a search narrows the list.
  // A search keeps the agents whose sessions found on this computer match it.
  const keep: AgentKind[] = !agentKinds.value.length ? []
    : !q ? AGENT_ORDER : AGENT_ORDER.filter((k) => unopened(externalSessions.value, k, q).length > 0);
  // Pinned chats have a group of their own at the top and are not repeated in their usual one.
  const { group: pinnedGroup, rest } = splitPinned(list, area.value, pinned.value);
  const groups = areaGroups(rest, area.value, Date.now(), keep);
  const rowMenu = useLeaving(menu);
  const { nav, fresh, indicator } = useListMotion(q, activeId.value && page.value === "chat" ? activeId.value : null, area.value);
  // The chat whose more button gets the focus back once the menu is closed (Escape, an action).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    [...(nav.current?.querySelectorAll<HTMLElement>(".side-more") ?? [])].find((b) => b.dataset.id === id)?.focus();
  });
  const closeMenu = (focusBack = false) => {
    if (focusBack && menu) refocus.current = menu.chat.id;
    setMenu(null);
  };
  // The more button opens the menu and closes it again.
  const openMenu = (chat: ChatSummary, at: MenuAt) => setMenu(at.under && menu?.under && menu.chat.id === chat.id ? null : { chat, ...at });
  // nested: a coordinator's thread, right under it (state/threads.ts).
  const row = (c: ChatSummary, nested = false) => (
    <RowWrap key={c.id} id={c.id} grow={fresh(c.id)}>
      <ChatRow
        chat={c} nested={nested} renaming={renaming === c.id} onRenamed={() => setRenaming(null)}
        menuOpen={menu?.chat.id === c.id} onMenu={(at) => openMenu(c, at)}
      />
    </RowWrap>
  );
  // A chat that works or waits in an area not on screen shows on that area's segment, since its
  // row is not in the list. Computed, so a streamed chunk re-renders nothing unless the state changes.
  const elsewhere = useComputed(() => Object.fromEntries(AREA_ORDER.map((a) => [a, a === area.value ? null : areaStatus(a)])));
  const mark = (c: string) => {
    const s = elsewhere.value[c];
    if (!s) return null;
    return <span class={`dot dot-${s}`} role="img" aria-label={`A chat in ${areaLabel(c)} ${s === "waiting" ? "is waiting for your answer" : "is working"}`} />;
  };
  // Matches the search finds in the other areas, which the list does not show.
  const matchesThere = q
    ? AREA_ORDER.filter((a) => a !== area.value).map((a) => ({ area: a, n: list.filter((c) => chatArea(c) === a).length })).filter((m) => m.n)
    : [];
  const agentsBox = useRef<HTMLDivElement>(null);
  useSpotlight(nav);
  useSpotlight(agentsBox);
  useMoreBelow(nav);

  return (
    <aside class="sidebar" aria-label="Chats">
      <SidebarEdge />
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
      <div class="area-switch" data-tour="areas">
        <span id="area-label" class="sr-only">Area</span>
        <Segments choices={AREA_ORDER} cur={area.value} labelId="area-label" pick={(a) => switchArea(a as Area)} labelOf={areaLabel} mark={mark} />
      </div>

      <div class="side-actions">
        <button type="button" class="side-action" data-tour="new-chat" title={`New chat (${keyLabel("N")})`} onClick={() => void startNewChat()}>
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
        {/* The pages, where the chats start, as other coding apps keep them; Settings stays at the foot. */}
        <button
          type="button" class={`side-action${page.value === "overview" ? " is-active" : ""}`}
          title={`Overview (${keyLabel("O", true)})`} aria-current={page.value === "overview" ? "page" : undefined} onClick={toggleOverview}
        >
          <Icon name="grid" /><span>Overview</span>
        </button>
        <button
          type="button" class={`side-action${page.value === "automations" ? " is-active" : ""}`}
          aria-current={page.value === "automations" ? "page" : undefined} onClick={toggleAutomations}
        >
          <Icon name="clock" /><span>Automations</span>
        </button>
        <button
          type="button" class={`side-action${page.value === "skills" ? " is-active" : ""}`}
          aria-current={page.value === "skills" ? "page" : undefined} onClick={() => openSkills()}
        >
          <Icon name="skill" /><span>Skills</span>
        </button>
        {/* December's calendar; the candle glows while today's door waits. */}
        {adventSeason() ? (
          <button
            type="button" class={`side-action side-advent${page.value === "advent" ? " is-active" : ""}`}
            aria-current={page.value === "advent" ? "page" : undefined} onClick={toggleAdvent}
          >
            <Icon name="gift" /><span>Advent</span>{doorWaiting() ? <i class="side-candle" aria-label="A door waits" /> : null}
          </button>
        ) : null}
      </div>

      <nav class="side-list" ref={nav}>
        <span class="side-indicator is-hidden" ref={indicator} aria-hidden="true" />
        {pinnedGroup ? (
          <section class="side-group side-pinned">
            <h2 class="side-group-name">{pinnedGroup.name}</h2>
            {pinnedGroup.chats.map((c) => row(c))}
          </section>
        ) : null}
        {groups.map((g) => {
          if (area.value !== "agents") {
            return (
              <section key={g.key} class="side-group">
                <h2 class="side-group-name" title={g.title}>{g.name}</h2>
                {nestThreads(g.chats).map((x) => row(x.chat, x.nested))}
              </section>
            );
          }
          // An agent folded away keeps only the chat that is open; a search shows everything.
          const folded = !q && foldedAgents.value.includes(g.key);
          const open = folded ? g.chats.find((c) => c.id === activeId.value) : undefined;
          return (
            <section key={g.key} class={`side-group${folded ? " is-folded" : ""}`}>
              <AgentHeading group={g} folded={folded} />
              <Collapse open={!folded}>
                {nestThreads(g.chats).map((x) => row(x.chat, x.nested))}
                <TerminalSessions agent={g.key as AgentKind} query={q} />
              </Collapse>
              {open ? row(open) : null}
            </section>
          );
        })}
        <SidebarHits found={found} />
        {q && groups.length === 0 && !pinnedGroup && !found.busy && !messageHits(found).length ? <p class="side-none">No chats match "{query.trim()}".</p> : null}
        {matchesThere.map((m) => (
          <button key={m.area} type="button" class="side-elsewhere" onClick={() => switchArea(m.area)}>
            {`${m.n} ${m.n === 1 ? "match" : "matches"} in ${areaLabel(m.area)}`}
          </button>
        ))}
      </nav>

      {/* The other agents on this computer, the same in every area; empty while the hub is off. */}
      <div class="side-agents-box" ref={agentsBox}><AgentsGroup /></div>

      <div class="side-bottom">
        <button
          type="button" class={`side-action${page.value === "settings" ? " is-active" : ""}`}
          title={`Settings (${keyLabel(",")})`} data-tour="settings" onClick={() => (page.value = "settings")}
        >
          <Icon name="gear" /><span>Settings</span>
        </button>
      </div>

      <ChatDragLayer />
      {rowMenu.shown ? (
        <RowMenu
          menu={rowMenu.shown} onClose={closeMenu} leaving={rowMenu.leaving} onAnimationEnd={rowMenu.onAnimationEnd}
          onRename={() => { setRenaming(rowMenu.shown!.chat.id); setMenu(null); }}
        />
      ) : null}
      <AgentPanel />
    </aside>
  );
}

/** An agent's heading in Agents: its name, whether it is installed, and a new chat with it. */
function AgentHeading({ group, folded }: { group: ChatGroup; folded: boolean }): JSX.Element {
  const kind = group.key as AgentKind;
  const info = agentKinds.value.find((k) => k.kind === kind);
  const missing = info ? !info.available : false;
  const name = info?.title ?? group.name;
  return (
    <div class={`side-agent-head${missing ? " is-missing" : ""}`}>
      <h2 class="side-group-name" title={missing ? info?.setup : undefined}>
        <button
          type="button" class="side-fold" aria-expanded={!folded} title={folded ? `Show the chats with ${name}` : `Fold the chats with ${name} away`}
          onClick={() => toggleAgentFold(kind)}
        >
          <span class="side-fold-chevron" aria-hidden="true" />
          <span class={`agent-mark agent-${kind}`} aria-hidden="true" />{name}
          {folded && group.chats.length ? <span class="side-fold-count">{group.chats.length}</span> : null}
        </button>
        {missing ? <span class="side-agent-missing">not installed</span> : null}
      </h2>
      <button
        type="button" class="icon-button side-agent-new" aria-label={`New chat with ${name}`}
        title={missing ? info?.setup : `New chat with ${name}`} onClick={() => void startAgentChat(kind)}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

/**
 * The list's motion: a new chat's row grows in, a chat that moves (newest first) slides to its place,
 * and the active row's background is one indicator that slides between rows. The other area's list
 * comes in from the side it lies on (Code below Chat), with the indicator already on its row.
 */
function useListMotion(query: string, active: string | null, shown: Area) {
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

/**
 * A chat's row, and beside it (a button may not hold another) its more button, which takes the place
 * of the time while the row is hovered or has the keyboard's focus.
 */
function ChatRow({ chat, nested, renaming, onRenamed, menuOpen, onMenu }: {
  chat: ChatSummary; nested?: boolean; renaming: boolean; onRenamed: () => void; menuOpen: boolean; onMenu: (at: MenuAt) => void;
}): JSX.Element {
  const status = useChatField(chat.id, rowStatus);
  const active = activeId.value === chat.id && page.value === "chat";
  // On screen in a column beside the focused one (chats side by side).
  const beside = !active && page.value === "chat" && shown.value.includes(chat.id);
  const pinnedRow = isPinned(chat.id);

  if (renaming) return <RenameInput class="side-row is-editing" value={chat.title} onDone={(t) => { if (t) void renameChat(chat.id, t); onRenamed(); }} />;

  return (
    <div class={`side-item${menuOpen ? " is-menu-open" : ""}${nested ? " is-thread" : ""}`}>
      <button
        type="button" class={`side-row${active ? " is-active" : ""}${beside ? " is-beside" : ""}`} aria-current={active ? "page" : undefined}
        title={chat.title}
        // Cmd or Ctrl and a click opens it beside the open chat; so does dragging it into the view.
        onClick={(e) => {
          if (consumeDragClick(chat.id)) return;
          if (commandKey(e) && canOpenBeside(chat.id)) openBeside(chat.id);
          else void openChat(chat.id);
        }}
        onPointerDown={(e) => pressRow(e, chat.id, chat.title)}
        onContextMenu={(e) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }); }}
      >
        {pinnedRow ? <span class="side-row-pin"><Icon name="pin" size={12} /><span class="sr-only">Pinned</span></span> : null}
        <span class="side-row-title">{chat.title}</span>
        <span class="side-row-end">
          {status ? (
            <span class={`dot dot-${status}`} role="img" aria-label={status === "waiting" ? "Waiting for your answer" : "Working"} />
          ) : (
            <span class="side-row-time">{relativeTime(chat.updatedAt)}</span>
          )}
        </span>
      </button>
      <button
        type="button" class="icon-button side-more" data-id={chat.id} aria-label={`More for ${chat.title}`}
        aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onMenu({ x: r.right, y: r.bottom, under: { top: r.top, bottom: r.bottom, right: r.right } });
        }}
      >
        <Icon name="more" />
      </button>
    </div>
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

// The menu's size before it is measured: its CSS min-width, and rows of 30 px with the separator.
const MENU_W = 184, MENU_ROW = 30, MENU_EDGE = 8;

/**
 * A chat's actions: pin, rename, export, copy its folder, delete. Arrow keys, Home and End move
 * between the items; Escape or Tab closes it and gives the focus back to the row's more button.
 */
function RowMenu({ menu, onClose, onRename, leaving, onAnimationEnd }: {
  menu: Menu; onClose: (focusBack?: boolean) => void; onRename: () => void; leaving: boolean; onAnimationEnd: (e: AnimationEvent) => void;
}): JSX.Element {
  const { chat } = menu;
  const ref = useRef<HTMLDivElement>(null);
  // Deleting removes the chat for good, so the item asks first, in its own place.
  const [confirming, setConfirming] = useState(false);
  const asked = useRef(false);
  const item = (label: string) => [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])].find((b) => b.textContent === label);
  useEffect(() => {
    // The question starts on No, so Enter alone never deletes; No goes back to Delete.
    if (confirming) { asked.current = true; item("No")?.focus(); } else if (asked.current) item("Delete")?.focus();
    else ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [confirming]);
  useEffect(() => {
    if (leaving) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Element;
      // The more button that opened it closes it with its own click.
      if (ref.current?.contains(t) || (menu.under && t.closest?.<HTMLElement>(".side-more")?.dataset.id === chat.id)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(true); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [leaving, menu]);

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

  const folder = chat.cwd.trim();
  const pinnedNow = isPinned(chat.id);
  const beside = canOpenBeside(chat.id);
  // Fork: a LocalCode chat only; one on a branch of its own can give the fork a branch too.
  const forkable = canFork(chat);
  const forkRows = forkable ? (chat.worktree ? 2 : 1) : 0;
  const copyFolder = async () => { showNote((await copyText(chat.cwd)) ? "Copied" : "Could not copy"); };

  // Its real size once it is on screen, so it stays inside the window.
  const [size, setSize] = useState({ w: MENU_W, h: ((folder ? 5 : 4) + (beside ? 1 : 0) + forkRows) * MENU_ROW + 19 });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.width && r.height && (r.width !== size.w || r.height !== size.h)) setSize({ w: r.width, h: r.height });
  });
  let left: number, top: number, origin: string, above = false;
  if (menu.under) {
    // Under the more button, right edges together; above it when there is no room below.
    left = menu.under.right - size.w;
    top = menu.under.bottom + 4;
    if (top + size.h > window.innerHeight - MENU_EDGE) { top = menu.under.top - 4 - size.h; above = true; }
    origin = above ? "100% 100%" : "100% 0";
  } else {
    left = Math.min(menu.x, window.innerWidth - MENU_EDGE - size.w);
    top = Math.min(menu.y, window.innerHeight - MENU_EDGE - size.h);
    origin = "0 0";
  }
  left = Math.max(MENU_EDGE, left);
  top = Math.max(MENU_EDGE, top);

  return (
    <div
      ref={ref} class={`row-menu${leaving ? " is-leaving" : ""}`} role="menu" aria-label={chat.title}
      style={{ left: `${left}px`, top: `${top}px`, transformOrigin: origin, ...(above ? { "--pop-y": "4px" } : {}) }}
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown}
    >
      {beside ? <button type="button" role="menuitem" onClick={() => { onClose(); openBeside(chat.id); }}>Open to the side</button> : null}
      <button type="button" role="menuitem" onClick={() => { togglePin(chat.id); onClose(true); }}>{pinnedNow ? "Unpin" : "Pin"}</button>
      <button type="button" role="menuitem" onClick={onRename}>Rename</button>
      {forkable ? (
        <button type="button" role="menuitem" title="A new chat with this conversation; this one stays" onClick={(e) => { onClose(); void forkChat(chat.id, { beside: commandKey(e) }); }}>
          {chat.worktree ? "Fork in your folder" : "Fork"}
        </button>
      ) : null}
      {forkable && chat.worktree ? (
        <button type="button" role="menuitem" title="A new chat on a new branch that starts where this one is" onClick={(e) => { onClose(); void forkChat(chat.id, { worktree: true, beside: commandKey(e) }); }}>
          Fork on a new branch
        </button>
      ) : null}
      <button type="button" role="menuitem" onClick={() => { void exportChat(chat.id); onClose(true); }}>Export as Markdown</button>
      {folder ? <button type="button" role="menuitem" onClick={() => { void copyFolder(); onClose(true); }}>Copy folder path</button> : null}
      <div class="row-menu-sep" role="separator" />
      {confirming ? (
        <div class="row-menu-confirm" role="group" aria-label="Delete chat?">
          <span class="row-menu-ask">Delete chat?</span>
          <button type="button" role="menuitem" class="danger" onClick={() => { void deleteChat(chat.id); onClose(); }}>Yes</button>
          <button type="button" role="menuitem" onClick={() => setConfirming(false)}>No</button>
        </div>
      ) : (
        <button type="button" role="menuitem" class="danger" onClick={() => setConfirming(true)}>Delete</button>
      )}
    </div>
  );
}
