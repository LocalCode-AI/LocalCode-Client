import { activeId, chats, page } from "../state/app";
import type { Area } from "../acp/types";
import { areaGroups, chatArea } from "../state/group";
import { splitSwitching } from "../state/split";

const AREA_RANK: Record<Area, number> = { chat: 0, code: 1, agents: 2 };
import { motionEase, motionMs, motionOff, motionPx } from "./motion";

// The chat switch, with the sidebar's list as the room it moves in: to a chat further down the
// list, the transcript on screen slides up and away and the new one comes up from below; to a chat
// further up, both go down. The old transcript (a copy of the turns that were on screen, laid over
// the new one) dissolves on the way out and its thread goes back up; the new chat's title slides
// the same way a little, its visible turns follow one after another as their thread draws down,
// and the composer settles last. Preact swaps the chat at once, so the composer takes typing
// throughout. The two areas are rooms one above the other: Chat on top, Code below it.

// Turns that come in one after another; any further visible turns come in with the last of them.
const STAGGERED_TURNS = 6;
// Where the entrance starts, in steps of --stagger-2 after the switch: the title first, the turns
// one step later, the composer after the fourth turn.
const TITLE_AT = 1.5;
const TURNS_AT = 2;
const COMPOSER_AT = 6;
// A chat that appeared this recently counts as brand new: it comes in from below.
const NEW_CHAT_MS = 2000;

/** 1: the new chat is further down the list (content moves up); -1: further up (content moves down). */
export type Way = 1 | -1;
interface Switch { id: string; from: string; at: number; way: Way }

let pending: Switch | null = null;
let ghost: { el: HTMLElement; anim: Animation; way: Way } | null = null;
let entering: Animation[] = [];
// When the last switch started.
let lastAt = 0;
// The way of an area switch about to happen (expectAreaSwitch); taken by the next change of chat.
let areaWay: Way | null = null;

const canAnimate = () => typeof Element !== "undefined" && typeof Element.prototype.animate === "function";

/** Watches the open chat. A switch from one chat to another while the chat page shows plays the sequence. */
export function installChatSwitch(): () => void {
  let prev = activeId.peek();
  // When each chat first showed up in the list, so a brand-new one is known.
  const born = new Map<string, number>();
  let known = new Set(chats.peek().map((c) => c.id));
  const stopChats = chats.subscribe((list) => {
    const now = performance.now();
    for (const c of list) if (!known.has(c.id)) born.set(c.id, now);
    known = new Set(list.map((c) => c.id));
  });
  const stopActive = activeId.subscribe((id) => {
    const from = prev;
    prev = id;
    const hinted = areaWay;
    areaWay = null;
    if (id === from) return;
    // Chats side by side: the focus moving between columns, or a column opening or closing, is no
    // switch; every chat involved stays on screen in its column.
    if (splitSwitching()) {
      stopEntering();
      pending = null;
      return;
    }
    // A switch from or to no chat at all plays only when it is an area switch.
    if ((!hinted && (!from || !id)) || page.peek() !== "chat" || motionOff() || !canAnimate()) {
      stopEntering();
      pending = null;
      return;
    }
    // Back to the chat that was on screen before a switch that never showed: it is still there, so
    // the leaving copy of it goes and nothing waits for an entrance.
    if (id && pending && pending.from === id) {
      stopEntering();
      dropGhost();
      pending = null;
      return;
    }
    const way = hinted ?? wayTo(from!, id!, performance.now() - (born.get(id!) ?? -Infinity) < NEW_CHAT_MS);
    leave(way, from);
    lastAt = performance.now();
    pending = id ? { id, from: from ?? "", at: lastAt, way } : null;
    // The other area had no chat open: its empty view comes in from the side that area lies on.
    if (!id) settleEmpty(way);
  });
  // Another page: the copy must not stay over it, and no entrance waits for the chat.
  const stopPage = page.subscribe((p) => {
    if (p === "chat") return;
    stopEntering();
    dropGhost();
    pending = null;
  });
  return () => {
    stopChats(); stopActive(); stopPage();
    stopEntering(); dropGhost(); pending = null; areaWay = null;
  };
}

/**
 * The next change of the open chat is an area switch that travels `way` (1: to Code, below; -1: to
 * Chat, above). It plays even when one of the two areas has no chat open.
 */
export function expectAreaSwitch(way: Way): void {
  areaWay = way;
}

/**
 * An area switch where neither area has a chat open: the open chat stays none, so nothing above
 * sees it. The empty view on screen leaves the way the switch travels, and the next one comes in
 * from the other side.
 */
export function playAreaSwitch(way: Way): void {
  if (page.peek() !== "chat" || motionOff() || !canAnimate()) return;
  leave(way);
  lastAt = performance.now();
  pending = null;
  settleEmpty(way);
}

/**
 * The empty view that comes in next rises from the side it comes from (its own entrance, in
 * chat.css, reads --reveal-rise). It is drawn by the next frame, before its entrance starts.
 */
function settleEmpty(way: Way): void {
  requestAnimationFrame(() => {
    const empty = document.querySelector<HTMLElement>(".main > .chat > .empty");
    empty?.style.setProperty("--reveal-rise", `${way * motionPx("--rise-2")}px`);
  });
}

/**
 * Which way a switch travels: into the other area by where the areas lie (Chat, Code, Agents from the top), within
 * one by the two chats' places in its sidebar list, across all its groups.
 */
export function wayTo(from: string, to: string, brandNew: boolean): Way {
  const list = chats.peek();
  const a = list.find((c) => c.id === from), b = list.find((c) => c.id === to);
  if (a && b && chatArea(a) !== chatArea(b)) return AREA_RANK[chatArea(b)] > AREA_RANK[chatArea(a)] ? 1 : -1;
  if (brandNew) return 1;
  const order = areaGroups(list, b ? chatArea(b) : "code").flatMap((g) => g.chats.map((c) => c.id));
  const i = order.indexOf(from), j = order.indexOf(to);
  return i >= 0 && j >= 0 && j < i ? -1 : 1;
}

/** Resolves once the leaving transcript is gone (at once when there is none). */
export function afterLeave(): Promise<void> {
  const g = ghost;
  if (!g || g.anim.playState !== "running") return Promise.resolve();
  return g.anim.finished.then(() => undefined, () => undefined);
}

/** True while `id` waits for its entrance (Transcript keeps its scroll hidden until then). */
export function switchPending(id: string): boolean {
  return pending?.id === id;
}

/**
 * The new chat is on screen, scrolled to where it lands: play its entrance. Called once its
 * transcript has content (or is known to have none).
 */
export function enterChat(id: string, scroll: HTMLElement | null): void {
  const sw = pending;
  if (!sw || sw.id !== id) return;
  pending = null;
  scroll?.classList.remove("switch-wait");
  if (!scroll || motionOff() || !canAnimate()) return;
  const chat = scroll.closest(".chat");
  const step = motionMs("--stagger-2");
  // The wait before the first part shrinks by however long the new chat took to show up; the steps
  // between the parts stay, so a slow render never collapses the sequence into one move.
  const wait = Math.max(0, TITLE_AT * step - (performance.now() - sw.at));
  const at = (k: number) => wait + (k - TITLE_AT) * step;
  const duration = motionMs("--dur-switch-in");
  const way = sw.way;
  const play = (el: Element, kf: Keyframe[], o: KeyframeAnimationOptions) => {
    const a = el.animate(kf, { fill: "backwards", easing: motionEase("--spring"), duration, ...o });
    entering.push(a);
    a.addEventListener("finish", () => { entering = entering.filter((x) => x !== a); });
  };
  const webkit = noBlur();
  // From `y` px (the other side of where the content went) and blurred, to its place; opacity is
  // full a little before the blur clears, so it reads sooner.
  const arrive = (y: number, b: number): Keyframe[] => [
    { opacity: 0, transform: `translateY(${y}px)`, ...(webkit ? {} : { filter: `blur(${b}px)` }) },
    { opacity: 1, offset: 0.5 },
    { opacity: 1, transform: "none", ...(webkit ? {} : { filter: "none" }) },
  ];

  // The title, then the folder beside it: the same way as the content, a shorter way.
  const head = chat?.querySelectorAll(".chat-head-title > *") ?? [];
  head.forEach((el, i) => play(el, arrive(way * motionPx("--switch-head"), motionPx("--blur-out")), { delay: at(TITLE_AT + i / 2) }));

  // The visible turns follow one after another; their thread lines draw down with them.
  const box = scroll.getBoundingClientRect();
  const turns = [...scroll.querySelectorAll<HTMLElement>(".column > .turn")].filter((t) => {
    const r = t.getBoundingClientRect();
    return r.bottom > box.top && r.top < box.bottom;
  });
  turns.forEach((t, i) => {
    const k = TURNS_AT + Math.min(i, STAGGERED_TURNS - 1);
    play(t, arrive(way * motionPx("--switch-in"), motionPx("--blur-in")), { delay: at(k) });
    for (const s of t.querySelectorAll(".thread > .step")) {
      play(s, [{ transform: "scaleY(0)", transformOrigin: "50% 0" }, { transform: "scaleY(1)", transformOrigin: "50% 0" }], {
        delay: at(k), pseudoElement: "::before",
      });
    }
  });

  // The composer settles last, a short way, and never goes out of sight: it may hold what you are
  // typing. While it has the focus or text, it stays put. A new chat's empty state has its own entrance.
  const dock = chat?.querySelector(".composer-wrap");
  const field = dock?.querySelector("textarea");
  const inUse = !!field && (document.activeElement === field || field.value !== "");
  if (dock && !inUse && !chat?.classList.contains("chat-empty")) {
    play(dock, [{ opacity: motionPx("--switch-dock-from"), transform: `translateY(${way * motionPx("--rise-3")}px)` }, { opacity: 1, transform: "none" }], { delay: at(COMPOSER_AT) });
  }
}

/**
 * The transcript on screen slides away the way the switch travels and dissolves, as a copy laid
 * over its place. A copy still leaving from a switch moments ago (the chat in between never showed)
 * goes on from where it is seen, turning round if the new switch travels the other way.
 */
function leave(way: Way, from?: string | null): void {
  // Beside other chats, the transcript that leaves is the one in the column of the chat switched from.
  const column = from ? document.querySelector<HTMLElement>(`.main .chat[data-chat="${CSS.escape(from)}"] > .scroll`) : null;
  const scroll = column ?? document.querySelector<HTMLElement>(".main > .chat > .scroll");
  if (ghost?.el.isConnected && ghost.anim.playState === "running" && (pending || performance.now() - lastAt < TURNS_AT * motionMs("--stagger-2"))) {
    stopEntering();
    if (ghost.way !== way) away(ghost.el, way, true);
    return;
  }
  const copy = (scroll ? copyOf(scroll) : null) ?? copyEmpty();
  stopEntering();
  dropGhost();
  if (!copy) return;
  document.body.append(copy);
  away(copy, way, false);
}

/** Blur costs every frame where the CPU draws it (WebKit, a window drawn in software): the same motion runs without it. */
const noBlur = () => {
  const c = document.documentElement.classList;
  return c.contains("platform-webkit") || c.contains("render-software");
};

/** Plays the copy's way out; `turning`: from how it looks now, for the rest of the time. */
function away(copy: HTMLElement, way: Way, turning: boolean): void {
  const webkit = noBlur();
  const blur = (b: string) => (webkit ? {} : { filter: b });
  const end: Keyframe = { opacity: 0, transform: `translateY(${-way * motionPx("--switch-out")}px)`, ...blur(`blur(${motionPx("--blur-out")}px)`) };
  let start: Keyframe = { opacity: 1, transform: "none", ...blur("blur(0px)") };
  let duration = motionMs("--dur-switch-out");
  if (turning && ghost) {
    const cs = getComputedStyle(copy);
    start = { opacity: cs.opacity, transform: cs.transform, ...blur(cs.filter === "none" ? "blur(0px)" : cs.filter) };
    const done = ghost.anim.effect?.getComputedTiming().progress ?? 0;
    duration = Math.max(motionMs("--dur-press"), duration * (1 - done));
    ghost.anim.cancel();
  }
  const anim = copy.animate([start, end], { duration, easing: motionEase("--ease-in"), fill: "forwards" });
  ghost = { el: copy, anim, way };
  anim.addEventListener("finish", () => { if (ghost?.el === copy) dropGhost(); });
}

/**
 * A copy of the turns that are on screen, over the transcript's place. A turn caught in the middle
 * of its own entrance (a quick second switch) keeps how it looks at this moment.
 */
function copyOf(scroll: HTMLElement): HTMLElement | null {
  const box = scroll.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const col = scroll.querySelector<HTMLElement>(":scope > .column");
  if (!col) return null;
  const g = document.createElement("div");
  g.className = "switch-ghost";
  g.setAttribute("aria-hidden", "true");
  g.inert = true;
  Object.assign(g.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  const c = col.cloneNode(false) as HTMLElement;
  c.classList.remove("is-running");
  let top: number | null = null;
  // The first turn on screen, found by halving (a long chat has a thousand turns), then on from there.
  const kids = col.children;
  let lo = 0, hi = kids.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kids[mid].getBoundingClientRect().bottom <= box.top) lo = mid + 1; else hi = mid;
  }
  for (let i = lo; i < kids.length; i++) {
    const t = kids[i];
    const r = t.getBoundingClientRect();
    if (r.top >= box.bottom) break;
    if (r.bottom <= box.top || !r.height) continue;
    if (top === null) top = r.top - box.top;
    const k = t.cloneNode(true) as HTMLElement;
    k.classList.remove("is-live");
    if (typeof t.getAnimations === "function" && t.getAnimations().length) {
      const cs = getComputedStyle(t);
      Object.assign(k.style, { opacity: cs.opacity, transform: cs.transform === "none" ? "" : cs.transform, filter: cs.filter === "none" ? "" : cs.filter });
    }
    c.append(k);
  }
  if (top === null) return null;
  c.style.top = `${top}px`;
  g.append(c);
  return g;
}

/**
 * A copy of the empty view on screen when no chat is open (an area's home or onboarding), over
 * the whole view: its ghost word is sized to the view, as it is on screen. The copy keeps its
 * place by margins, so it is not the ghost word's box.
 */
function copyEmpty(): HTMLElement | null {
  const chat = document.querySelector<HTMLElement>(".main > .chat");
  const empty = chat?.querySelector<HTMLElement>(":scope > .empty");
  if (!chat || !empty) return null;
  const box = chat.getBoundingClientRect(), r = empty.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const g = document.createElement("div");
  g.className = "switch-ghost";
  g.setAttribute("aria-hidden", "true");
  g.inert = true;
  Object.assign(g.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  const c = empty.cloneNode(true) as HTMLElement;
  Object.assign(c.style, { margin: "0", marginTop: `${r.top - box.top}px`, marginLeft: `${r.left - box.left}px`, width: `${r.width}px`, height: `${r.height}px` });
  g.append(c);
  return g;
}

function stopEntering(): void {
  for (const a of entering) a.cancel();
  entering = [];
}

function dropGhost(): void {
  ghost?.anim.cancel();
  ghost?.el.remove();
  ghost = null;
}
