import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentKind, ChatKind, ChatMode, RewindMode } from "../acp/types";
import { keyLabel } from "../keys";
import { activeId, chats, chatState, loadingChats, models, previewRewind, renameChat, rewindTo, send, sentAttachments, setConfigOption, setMode, setModel, settings } from "../state/app";
import { ownTurn, thinkingOption, type ChatState } from "../state/chat";
import { chatKind } from "../state/group";
import { area, headerPicker, renameRequest, showNote } from "../state/ui";
import { shown } from "../state/split";
import { afterLeave, enterChat, switchPending } from "./chatSwitch";
import { Composer } from "./Composer";
import { decodeTitle } from "./decode";
import { AgentsHome, agentName, ChatHome, Empty, NoChat, QuickEmpty } from "./Empty";
import { baseName } from "./files";
import { Icon } from "./Icon";
import { AssistantStep, NoticeLine, SteerStep, UserMessage } from "./Message";
import { BranchBadge } from "./Branch";
import { ChangesCount, ChangesPanel } from "./Changes";
import { JobsBar } from "./JobsBar";
import { QueueBar } from "./QueueBar";
import { GoalBar } from "./GoalBar";
import { ThreadBoard } from "./ThreadBoard";
import { Onboarding } from "./Onboarding";
import { growStep, motionEase, motionMs, motionOff, motionPx, useLeaving, usePageIn } from "./motion";
import { MenuButton, type PickItem } from "./Picker";
import { RenameInput } from "./Sidebar";
import { PageHead } from "./TitleBar";
import { PlanCard } from "./PlanCard";
import { RewindMenu, rewindNote, type RewindAsk } from "./RewindMenu";
import { BtwCard } from "./BtwCard";
import { ForkMenu, type ForkAsk } from "./ForkMenu";
import { forkChat } from "../state/fork";
import { ShownChat } from "./shownChat";
import { SplitView, type ColumnInfo } from "./Split";
import { ToolRow } from "./ToolRow";
import { TerminalButton } from "./Terminal";
import { terminalAvailable } from "../state/terminal";
import { SubagentRow, splitSubagentSteps } from "./Subagent";
import { groupTurns, userBefore, type Turn } from "./turns";
import { useChatField } from "./useChat";
import { findTarget, jumpTarget } from "../state/search";
import { clearFound, revealFound } from "./jump";

const MODES: Array<{ id: ChatMode; label: string; hint: string }> = [
  { id: "build", label: "Build", hint: "Changes files and runs commands" },
  { id: "plan", label: "Plan", hint: "Reads and plans, changes nothing" },
  { id: "debug", label: "Debug", hint: "Hunts down the cause of a bug" },
];

// Within this distance of the bottom the view keeps following new output.
const FOLLOW_PX = 80;

export function ChatView(): JSX.Element {
  const enter = usePageIn();
  // Chats side by side: each column is an open chat of its own (Split.tsx).
  const side = shown.value;
  if (side.length >= 2) return <SplitView ids={side} column={splitColumn} />;
  const id = activeId.value;
  const summary = id ? chats.value.find((c) => c.id === id) : undefined;
  if (!id || !summary) {
    if (area.value === "chat" || area.value === "agents") {
      return (
        <section class={`chat${enter}`}>
          <PageHead />
          {area.value === "chat" ? <ChatHome /> : <AgentsHome />}
        </section>
      );
    }
    return (
      <section class={`chat${enter}`}>
        <PageHead />
        {/* Settings arrive with the chat list, so an empty list then really means no project chats yet. */}
        {settings.value && !chats.value.some((c) => chatKind(c) === "code") ? <Onboarding /> : <NoChat />}
      </section>
    );
  }
  return <OpenChat id={id} title={summary.title} cwd={summary.cwd} kind={chatKind(summary)} agent={summary.agent} enter={enter} />;
}

/** One column of the split view: the chat as it opens on its own, with a way to close the column. */
function splitColumn(id: string, info: ColumnInfo): JSX.Element | null {
  const summary = chats.value.find((c) => c.id === id);
  if (!summary) return null;
  return <OpenChat id={id} title={summary.title} cwd={summary.cwd} kind={chatKind(summary)} agent={summary.agent} enter="" column={info} />;
}

const pickBlank = (s: ChatState) => s.items.length === 0 && !s.running;

function OpenChat({ id, title, cwd, kind, agent, enter, column }: { id: string; title: string; cwd: string; kind: ChatKind; agent?: AgentKind; enter: string; column?: ColumnInfo }): JSX.Element {
  // A chat with nothing in it yet: its composer comes in after the greeting.
  const blank = useChatField(id, pickBlank);
  // Only the transcript follows every streamed chunk; the rest reads the fields it needs (useChatField).
  // A quick chat has no folder: no folder in the header, no modes, no file completion.
  return (
    <ShownChat.Provider value={id}>
      <section class={`chat${enter}${blank ? " chat-empty" : ""}${kind === "chat" ? " chat-quick" : ""}`} aria-label={title} data-chat={id}>
        <Header id={id} title={title} cwd={cwd} kind={kind} agent={agent} column={column} />
        {/* What the agent changed here, at the chat's right edge (Changes.tsx); the header's "+12 −3" opens it. */}
        {kind === "code" && !agent ? <ChangesPanel id={id} /> : null}
        <Transcript key={id} id={id} cwd={cwd} kind={kind} agent={agent} />
        {/* A side question (/btw) floats over the end of the chat, above the bars (BtwCard.tsx). */}
        {!agent ? <BtwCard id={id} /> : null}
        {/* Commands the agent left running in the background, above the composer (JobsBar.tsx). */}
        {kind === "code" && !agent ? <JobsBar id={id} /> : null}
        {/* Your messages waiting for the turn to end, and a steer on its way (QueueBar.tsx). */}
        {!agent ? <QueueBar id={id} /> : null}
        {/* The chat's goal, nearest the composer: what the agent works toward over many turns (GoalBar.tsx). */}
        {!agent ? <GoalBar id={id} /> : null}
        <Composer chatId={id} cwd={cwd} kind={kind} agent={agent} centred={blank && kind === "chat"} />
      </section>
    </ShownChat.Provider>
  );
}

const pickMode = (s: ChatState) => s.mode;

/** A chat with another agent: its name where LocalCode's chats have their mode and model, which are the agent's own. */
function AgentBadge({ agent }: { agent: AgentKind }): JSX.Element {
  return <span class="agent-badge" title={`This chat runs in ${agentName(agent)}`}><span class={`agent-mark agent-${agent}`} aria-hidden="true" />{agentName(agent)}</span>;
}

/**
 * A chat opened from a session still open in its terminal: a green live knot and a quiet line say
 * that what comes in there shows here. It goes once you write here (the chat is yours then) or the
 * session goes quiet.
 */
export function FollowHint({ on }: { on: boolean }): JSX.Element | null {
  const { shown, leaving, onAnimationEnd } = useLeaving(on);
  if (!shown) return null;
  return (
    <span
      class={`follow-hint${leaving ? " is-leaving" : ""}`} role="status" onAnimationEnd={onAnimationEnd}
      title="New steps from the terminal show here as they happen. Write here to continue the chat in LocalCode."
    >
      <span class="terminal-dot is-live" aria-hidden="true" />
      <span class="follow-hint-label">Following the terminal session</span>
    </span>
  );
}

function Header({ id, title, cwd, kind, agent, column }: { id: string; title: string; cwd: string; kind: ChatKind; agent?: AgentKind; column?: ColumnInfo }): JSX.Element {
  // A chat on a branch of its own shows the branch beside its folder.
  const summary = chats.value.find((c) => c.id === id);
  const worktree = summary?.worktree;
  const mode = useChatField(id, pickMode);
  // Thinking on or off for this chat: only when its model can be told (the agent says so).
  const thinking = useChatField(id, thinkingOption);
  const [renaming, setRenaming] = useState(false);
  // The palette's "Rename chat".
  useEffect(() => {
    if (renameRequest.value !== id) return;
    renameRequest.value = null;
    setRenaming(true);
  }, [renameRequest.value, id]);
  const ml = models.value;
  const modeInfo = MODES.find((m) => m.id === mode) ?? MODES[0];
  const modeItems: PickItem[] = MODES.map((m) => ({
    id: m.id, label: m.label, hint: m.hint, checked: m.id === mode, ...(m.id === "debug" ? { tone: "rose" as const } : {}),
  }));
  const modelItems: PickItem[] = (ml?.models ?? []).map((m) => ({ id: m, label: m, checked: m === ml?.current }));
  const thinkingNow = thinking?.options.find((o) => o.value === thinking.currentValue);
  const thinkingItems: PickItem[] = (thinking?.options ?? []).map((o) => ({
    id: o.value, label: o.name, ...(o.description ? { hint: o.description } : {}), checked: o.value === thinking?.currentValue,
  }));
  // Beside other chats, /mode and /model open the pickers of the column with the focus only, and
  // only that column shows the model (one for all chats), which leaves the others room for their title.
  const focused = activeId.value === id;
  const picker = focused ? headerPicker.value : null;
  // A tile in the grid's second row is not the window's top row: its header does not drag the window.
  const drag = !column || column.top ? true : undefined;

  return (
    <PageHead first={!column || column.first} drag={!!drag}>
      <div class="chat-head-title" data-tauri-drag-region={drag}>
        {renaming ? (
          <RenameInput class="head-rename" value={title} onDone={(t) => { if (t) void renameChat(id, t); setRenaming(false); }} />
        ) : (
          <h1 title={column ? "Drag to move, double click to rename" : "Double click to rename"} onDblClick={() => setRenaming(true)}>{title}</h1>
        )}
        {kind === "code" ? <span class="chat-head-folder" title={cwd} data-tauri-drag-region={drag}>{baseName(cwd)}</span> : null}
        {kind === "code" && !agent && worktree ? <BranchBadge id={id} branch={worktree.branch} base={worktree.base} /> : null}
      </div>
      <div class="chat-head-tools" data-tauri-drag-region={drag}>
        {kind === "code" && !agent ? <ChangesCount id={id} /> : null}
        {agent ? <FollowHint on={!!summary?.following} /> : null}
        {agent ? <AgentBadge agent={agent} /> : null}
        {kind === "code" && !agent ? (
          <MenuButton
            open={picker === "mode"} setOpen={(v) => (headerPicker.value = v ? "mode" : null)}
            items={modeItems} onPick={(it) => void setMode(it.id as ChatMode)}
            label={`Mode: ${modeInfo.label}`} title="Mode" class={mode === "debug" ? "tone-rose" : undefined}
          >
            {modeInfo.label}
          </MenuButton>
        ) : null}
        {agent || (column && !focused) ? null : <MenuButton
          open={picker === "model"} setOpen={(v) => (headerPicker.value = v ? "model" : null)}
          items={modelItems} onPick={(it) => void setModel(it.id)}
          label={`Model: ${ml?.current ?? "unknown"}`} title={ml ? `${ml.current} on ${ml.provider}` : "Model"} class="model-button"
        >
          <span class="model-name">{ml?.current || "Model"}</span>
        </MenuButton>}
        {/* Each column shows its own chat's; a press focuses the column first (Split.tsx). */}
        {thinking && !agent ? (
          <MenuButton
            open={picker === "thinking"} setOpen={(v) => (headerPicker.value = v ? "thinking" : null)}
            items={thinkingItems} onPick={(it) => void setConfigOption(id, thinking.id, it.id)}
            label={`Thinking: ${thinkingNow?.name ?? thinking.currentValue}`} title={thinking.description ?? "Thinking"} class="thinking-button"
          >
            <span class="thinking-label">Thinking</span>
            <span class="thinking-value">{(thinkingNow?.name ?? thinking.currentValue).toLowerCase()}</span>
          </MenuButton>
        ) : null}
        {/* A terminal in this chat's folder, under the chat (Terminal.tsx). */}
        {kind === "code" && terminalAvailable() ? <TerminalButton chatId={id} /> : null}
        {column ? (
          <button
            type="button" class="icon-button split-max" aria-label={column.maximized ? `Restore the grid: ${title}` : `Maximize: ${title}`}
            title={`${column.maximized ? "Restore the grid" : "Maximize"} (${keyLabel("M", true)})`} onClick={column.toggleMaximize}
          >
            <Icon name={column.maximized ? "shrink" : "expand"} />
          </button>
        ) : null}
        {column ? (
          <button type="button" class="icon-button split-close" aria-label={`Close column: ${title}`} title="Close column" onClick={column.close}>
            <Icon name="x" />
          </button>
        ) : null}
      </div>
    </PageHead>
  );
}

// Where each chat was left: the turn at the top of the view and how far its top was from the view's
// (turns above it may come back at placeholder heights, so a raw scrollTop would land elsewhere),
// and whether it was following the bottom.
interface Place { key: string | null; offset: number; top: number; follow: boolean }
const places = new Map<string, Place>();

/** The first turn on screen in a transcript, found by halving: a long chat has a thousand turns. */
function firstVisible(scroll: HTMLElement, col: HTMLElement): HTMLElement | null {
  const top = scroll.getBoundingClientRect().top;
  const turns = col.children;
  let lo = 0, hi = turns.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (turns[mid].getBoundingClientRect().bottom <= top) lo = mid + 1; else hi = mid;
  }
  const t = turns[lo] as HTMLElement | undefined;
  return t?.classList.contains("turn") ? t : null;
}
// A chat switched to with more items than this is laid out only once the old transcript has left:
// laying out a very long chat takes a long frame, which then falls between the two halves of the
// switch instead of stalling the old transcript's dissolve.
const HOLD_ITEMS = 300;

function Transcript({ id, cwd, kind, agent }: { id: string; cwd: string; kind: ChatKind; agent?: AgentKind }): JSX.Element {
  const st = chatState(id).value;
  // Replayed by the agent right now: what is there is not the whole chat yet.
  const loading = loadingChats.value.has(id);
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  // A running chat, or one left at its bottom, opens at the bottom; any other where it was left.
  const [place] = useState(() => places.get(id));
  const follow = useRef(!place || place.follow || st.running);
  const [held, setHeld] = useState(() => switchPending(id) && st.items.length > HOLD_ITEMS);
  // For the unmount: whether what is on screen is the chat as it was left.
  const shownAsIs = useRef(false);
  shownAsIs.current = !held && !loading;
  useEffect(() => {
    if (!held) return;
    let live = true;
    void afterLeave().then(() => { if (live) setHeld(false); });
    return () => { live = false; };
  }, []);
  const lastTop = useRef(0);
  const lastUser = useRef<string | undefined>(undefined);
  const hadRun = useRef(false);
  // Turns that appear after the first render are new (a message you just sent), not an opened chat.
  const shown = useRef(false);
  useEffect(() => { shown.current = true; }, []);
  const turns = groupTurns(st.items);
  let newestUser: string | undefined;
  for (let i = turns.length - 1; i >= 0 && newestUser === undefined; i--) newestUser = turns[i].user?.id;
  if (st.running) hadRun.current = true;
  // Stable across renders, so finished turns stay memoized; it reads the turns of the moment.
  const turnsNow = useRef(turns);
  turnsNow.current = turns;
  const retry = useCallback((index: number) => {
    const u = userBefore(turnsNow.current, index);
    // A message another agent sent never goes out again as yours.
    if (u && u.from === undefined) void send(u.text, sentAttachments(id, u.id));
  }, []);

  // "Rewind to here" on one of your messages: the question opens once the agent said what would
  // happen to the files. Chats with other agents have none (their history lives in that agent).
  const [rewindAsk, setRewindAsk] = useState<RewindAsk | null>(null);
  const rewindMenu = useLeaving(rewindAsk);
  const rewindButton = useRef<HTMLElement | null>(null);
  const askRewind = useCallback(async (itemId: string, button: HTMLElement) => {
    const turn = ownTurn(chatState(id).value.items, itemId);
    const turnIndex = turnsNow.current.findIndex((t) => t.user?.id === itemId);
    if (turn < 0 || turnIndex < 0 || chatState(id).value.running) return;
    rewindButton.current = button;
    const preview = await previewRewind(id, turn);
    if (typeof preview === "string") return showNote(preview, REWIND_NOTE_MS);
    setRewindAsk({ itemId, turn, turnIndex, under: button.getBoundingClientRect(), preview });
  }, [id]);
  const closeRewind = (focusBack = false) => {
    setRewindAsk(null);
    if (focusBack) rewindButton.current?.focus();
  };

  // "Fork from here": the chat up to that message and its answer, as a new chat that opens (beside
  // with Ctrl or Cmd). A chat on a branch of its own first asks where the fork works.
  const [forkAsk, setForkAsk] = useState<ForkAsk | null>(null);
  const forkMenu = useLeaving(forkAsk);
  const forkButton = useRef<HTMLElement | null>(null);
  const askFork = useCallback((itemId: string, button: HTMLElement, beside: boolean) => {
    const turn = ownTurn(chatState(id).value.items, itemId);
    if (turn < 0) return;
    const branch = chats.value.find((c) => c.id === id)?.worktree?.branch;
    if (!branch) { void forkChat(id, { turn, beside }); return; }
    forkButton.current = button;
    setForkAsk({ turn, under: button.getBoundingClientRect(), branch });
  }, [id]);
  const closeFork = (focusBack = false) => {
    setForkAsk(null);
    if (focusBack) forkButton.current?.focus();
  };
  const pickRewind = async (mode: RewindMode) => {
    const ask = rewindAsk;
    if (!ask) return;
    setRewindAsk(null);
    // The turns from that message on glide away toward the composer while the agent goes back;
    // the message lands in the composer once they are gone.
    const away = mode === "files" ? [] : slideAway(column.current, ask.turnIndex);
    const r = await rewindTo(id, ask.turn, mode, true, Promise.all(away.map((a) => a.finished.catch(() => undefined))));
    if (typeof r === "string") {
      for (const a of away) a.cancel();
      return showNote(r, REWIND_NOTE_MS);
    }
    showNote(rewindNote(r), REWIND_NOTE_MS);
  };

  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    // Held back or loading: nothing of the chat is laid out yet, so there is nowhere to go.
    if (held || loading) return;
    if (el && !placed.current && place && !follow.current && st.items.length) {
      // Back where it was left, before anything is drawn: the same turn at the same distance from the top.
      placed.current = true;
      lastUser.current = newestUser;
      const anchor = place.key === null ? null : column.current?.querySelector<HTMLElement>(`:scope > .turn[data-key="${CSS.escape(place.key)}"]`);
      if (anchor) el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - place.offset;
      else el.scrollTop = place.top;
      lastTop.current = el.scrollTop;
      return;
    }
    // Your own new message always brings the view back down.
    if (newestUser !== lastUser.current) { lastUser.current = newestUser; follow.current = true; }
    if (el && follow.current) { el.scrollTop = el.scrollHeight; lastTop.current = el.scrollTop; }
  }, [st, loading, held]);

  // A chat opened from the search goes to the place found, before its entrance plays there
  // (state/search.ts, jump.ts). The word stays lit until a click in the chat or another chat.
  const target = jumpTarget.value;
  useLayoutEffect(() => {
    const el = scroller.current, col = column.current;
    if (!target || target.chatId !== id || held || loading || !st.items.length || !el || !col) return;
    jumpTarget.value = null;
    const found = findTarget(st.items, target);
    if (!found || !revealFound(el, col, found)) return;
    placed.current = true;
    follow.current = false;
    lastTop.current = el.scrollTop;
  }, [target, loading, held, st.items.length]);
  useEffect(() => clearFound, []);

  // Once the chat switched to is on screen where it lands, its entrance plays (chatSwitch.ts).
  useLayoutEffect(() => {
    if (!loading && !held) enterChat(id, scroller.current);
  }, [loading, held]);

  // Leaving the chat: remember where it was, if it was on screen as it is (not held back, loading or empty).
  useLayoutEffect(() => () => {
    const el = scroller.current, col = column.current;
    if (!el || !col || !col.isConnected || !shownAsIs.current) return;
    const turn = firstVisible(el, col);
    places.set(id, {
      key: turn?.dataset.key ?? null,
      offset: turn ? turn.getBoundingClientRect().top - el.getBoundingClientRect().top : 0,
      top: el.scrollTop, follow: follow.current,
    });
  }, []);

  // Turns off screen are laid out late (content-visibility), so their real height arrives after the scroll above.
  const hasItems = st.items.length > 0 || st.running;
  useEffect(() => {
    const el = scroller.current, col = column.current;
    if (!el || !col) return;
    const ro = new ResizeObserver(() => {
      if (follow.current) { el.scrollTop = el.scrollHeight; lastTop.current = el.scrollTop; }
    });
    ro.observe(col);
    // The view itself shrinks too, when something above the composer comes in (waiting messages).
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasItems, held]);

  // Content may grow between our scroll and its event, so only a move up counts as leaving the bottom.
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    // The rewind question hangs off its button: it does not stay behind when the button moves.
    if (rewindAsk && Math.abs(el.scrollTop - lastTop.current) > 1) setRewindAsk(null);
    if (forkAsk && Math.abs(el.scrollTop - lastTop.current) > 1) setForkAsk(null);
    if (el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX) follow.current = true;
    else if (el.scrollTop < lastTop.current) follow.current = false;
    lastTop.current = el.scrollTop;
  };

  // A chat switched to that is still loading stays unseen until its entrance.
  const wait = loading && switchPending(id) ? " switch-wait" : "";
  const following = !!agent && !!chats.value.find((c) => c.id === id)?.following;
  if (held) return <div class="scroll switch-wait" ref={scroller} />;
  if (st.items.length === 0 && !st.running) {
    // Still loading: nothing yet, rather than the empty state of a chat that is not empty.
    if (loading) return <div class={`scroll${wait}`} ref={scroller} />;
    return (
      <div class="scroll" ref={scroller}>
        <div class="column column-empty">{kind === "chat" ? <QuickEmpty /> : <Empty folder={baseName(cwd)} path={cwd} agent={agent} id={id} />}</div>
      </div>
    );
  }

  return (
    <div class={`scroll${wait}`} ref={scroller} onScroll={onScroll} onPointerDown={clearFound}>
      {/* While a turn runs, Retry hides through this class, so finished turns need not re-render. The
          same while the chat follows its terminal session: the turn there may still be going. */}
      <div class={`column${st.running ? " is-running" : ""}${following ? " is-following" : ""}`} ref={column}>
        {turns.map((t, i) => {
          // A question can only be open in the newest turn (tool ids repeat across turns).
          const newest = i === turns.length - 1;
          return (
            <TurnView
              key={t.key} turn={t} index={i} live={st.running && newest}
              waitingFor={newest ? st.permission?.toolCallId : undefined} fresh={shown.current} onRetry={retry}
              onRewind={agent ? undefined : askRewind} asking={!!rewindAsk && rewindAsk.itemId === t.user?.id}
              onFork={agent ? undefined : askFork}
            />
          );
        })}
        {/* A coordinator's threads (/threads): the plan to start, then where each thread stands. */}
        {kind === "code" && !agent ? <ThreadBoard id={id} /> : null}
        {/* Announces the run, not every streamed word. */}
        <p class="sr-only" role="status" aria-live="polite">{st.running ? "LocalCode is working" : hadRun.current ? "Done" : ""}</p>
      </div>
      {rewindMenu.shown ? (
        <RewindMenu
          ask={rewindMenu.shown} onPick={(m) => void pickRewind(m)} onClose={closeRewind}
          leaving={rewindMenu.leaving} onAnimationEnd={rewindMenu.onAnimationEnd}
        />
      ) : null}
      {forkMenu.shown ? (
        <ForkMenu
          ask={forkMenu.shown} onClose={closeFork}
          onPick={(worktree, beside) => { const ask = forkAsk; setForkAsk(null); if (ask) void forkChat(id, { turn: ask.turn, worktree, beside }); }}
          leaving={forkMenu.leaving} onAnimationEnd={forkMenu.onAnimationEnd}
        />
      ) : null}
    </div>
  );
}

// A rewind's outcome is worth reading: the status line holds it a little longer.
const REWIND_NOTE_MS = 4000;

/**
 * The turns from `from` on leave like what closes: shorter than an entrance, on the ease-in, a
 * small way down toward the composer their message goes back to. Nothing moves with motion off.
 */
function slideAway(col: HTMLElement | null, from: number): Animation[] {
  if (!col || motionOff()) return [];
  const turns = [...col.children].filter((c) => c.classList.contains("turn")).slice(from) as HTMLElement[];
  if (!turns.length || typeof turns[0].animate !== "function") return [];
  const timing: KeyframeAnimationOptions = { duration: motionMs("--dur-out-3"), easing: motionEase("--ease-in"), fill: "forwards" };
  const down = `translateY(${motionPx("--rise-2")}px)`;
  return turns.map((el) => el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: down }], timing));
}

/** A subagent without steps yet: the same empty list each render, so its row stays memoized. */
const NO_STEPS: Extract<Turn["steps"][number], { type: "tool" }>[] = [];

interface TurnProps {
  turn: Turn; index: number; live: boolean; waitingFor: string | undefined; fresh: boolean;
  onRetry: (index: number) => void;
  /** Rewind to before the turn's message (yours, in a LocalCode chat); `asking`: its question is open. */
  onRewind?: (itemId: string, button: HTMLElement) => void; asking?: boolean;
  /** Fork the chat up to the turn's message (yours, in a LocalCode chat). */
  onFork?: (itemId: string, button: HTMLElement, beside: boolean) => void;
}

// Items never change in place, so a turn whose steps are the same objects looks the same.
const sameTurn = (a: Turn, b: Turn) => a.user === b.user && a.answer === b.answer && a.retryAtEnd === b.retryAtEnd
  && a.steps.length === b.steps.length && a.steps.every((s, i) => s === b.steps[i]);

/**
 * Only the turn that changed re-renders: in a long chat a streamed chunk touches the live turn
 * alone. `fresh` only matters when the turn mounts.
 */
const TurnView = memo(TurnViewImpl, (a: TurnProps, b: TurnProps) => a.live === b.live
  && a.waitingFor === b.waitingFor && a.index === b.index && a.onRetry === b.onRetry
  && a.onRewind === b.onRewind && a.onFork === b.onFork && a.asking === b.asking && sameTurn(a.turn, b.turn));

function TurnViewImpl({ turn, index, live, waitingFor, fresh, onRetry, onRewind, asking, onFork }: TurnProps): JSX.Element {
  const retry = useCallback(() => onRetry(index), [onRetry, index]);
  // A subagent's own steps hang off its task call (Subagent.tsx), not off the turn's thread.
  const { top: steps, children } = splitSubagentSteps(turn.steps);
  const last = steps[steps.length - 1];
  const working = live && !waitingFor && (!last || last.type === "notice" || last.type === "plan" || last.type === "steer"
    || (last.type === "tool" && (last.status === "completed" || last.status === "failed")));
  // A thread that ends on a step stops at that step's knot instead of running on into nothing.
  const endsOnKnot = working || last?.type === "tool" || last?.type === "plan";
  const thread = useThreadGrowth(live, fresh);

  return (
    <div class={`turn${live ? " is-live" : ""}`} data-key={turn.key}>
      {turn.user ? <UserMessage item={turn.user} onRewind={turn.user.from === undefined ? onRewind : undefined} asking={asking} onFork={turn.user.from === undefined ? onFork : undefined} /> : null}
      {/* The turn's number, at the head of its thread (outside it: the thread's children are its steps). */}
      {steps.length || working ? <div class="turn-index" aria-hidden="true"><span>{String(index + 1).padStart(2, "0")}</span></div> : null}
      {steps.length || working ? (
        <div ref={thread} class={`thread${endsOnKnot ? " ends-on-knot" : ""}`}>
          {steps.map((s) => {
            if (s.type === "assistant") {
              return <AssistantStep key={s.id} item={s} answer={s === turn.answer} live={live && s === last} onRetry={turn.user?.from === undefined ? retry : undefined} />;
            }
            if (s.type === "tool" && s.subagent && waitingFor !== s.id) {
              return <SubagentRow key={s.id} item={s} steps={children.get(s.id) ?? NO_STEPS} waitingFor={waitingFor} />;
            }
            if (s.type === "tool") return <ToolRow key={s.id} item={s} waiting={waitingFor === s.id} />;
            if (s.type === "notice") return <NoticeLine key={s.id} item={s} />;
            if (s.type === "steer") return <SteerStep key={s.id} item={s} />;
            if (s.type === "plan") return <PlanCard key={s.id} item={s} />;
            return null;
          })}
          {working ? (
            <div class="step step-tool knot-running step-working">
              <span class="knot" aria-hidden="true" />
              <div class="tool-row"><span class="tool-title">Working</span></div>
            </div>
          ) : null}
        </div>
      ) : null}
      {/* No answer came (failed, cancelled, an error): the way to try again sits under the thread. */}
      {turn.retryAtEnd && !live ? (
        <div class="turn-retry">
          <button type="button" class="quiet-button" onClick={retry}>
            <Icon name="retry" /><span>Retry</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * While a turn runs, each step that lengthens the thread grows in (growStep). Counting rows, not
 * elements: a tool row that takes the "Working" row's place is the same knot, so it goes on
 * growing from where the "Working" row was instead of starting over.
 */
function useThreadGrowth(live: boolean, fresh: boolean) {
  const thread = useRef<HTMLDivElement>(null);
  // A chat opened while it runs shows its steps as they are; a new turn grows from its first knot.
  const rows = useRef<number | null>(fresh ? 0 : null);
  const growing = useRef(new Map<number, { el: Element; at: number; end: number }>());
  // Steps already on the thread; a tool step that shows up later while the turn runs decodes its title.
  const seen = useRef(new WeakSet<Element>());
  useLayoutEffect(() => {
    const el = thread.current;
    const n = el?.children.length ?? 0;
    for (const step of el?.children ?? []) {
      if (seen.current.has(step)) continue;
      seen.current.add(step);
      if (live && rows.current !== null && step.matches(".step-tool:not(.step-working)")) decodeTitle(step as HTMLElement);
    }
    if (el && live && !motionOff()) {
      const now = performance.now();
      for (const [i, g] of growing.current) {
        const cur = el.children[i] as HTMLElement | undefined;
        if (!cur || now >= g.end) growing.current.delete(i);
        else if (cur !== g.el) { growStep(cur, now - g.at); g.el = cur; }
      }
      if (rows.current !== null && n > rows.current) {
        const span = motionMs("--dur-3") / 2 + motionMs("--dur-2");
        for (let i = rows.current; i < n; i++) {
          growStep(el.children[i] as HTMLElement, 0);
          growing.current.set(i, { el: el.children[i], at: now, end: now + span });
        }
      }
    }
    rows.current = n;
  });
  return thread;
}
