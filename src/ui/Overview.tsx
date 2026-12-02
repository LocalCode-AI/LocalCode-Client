import { useComputed, useSignal, type Signal } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ChatSummary } from "../acp/types";
import { commandKey, keyLabel } from "../keys";
import { answerPermissionIn, chats, models, openChat, page } from "../state/app";
import type { ChatState } from "../state/chat";
import {
  age, lastStep, overviewGroups, quickAsk, stateNow, todoProgress, whereOf, whoOf, type OverviewGroup, type TileState,
} from "../state/overview";
import { canOpenBeside, openBeside } from "../state/split";
import { startNewChat } from "./actions";
import { Ghost } from "./Empty";
import { Icon } from "./Icon";
import { usePageIn } from "./motion";
import { PageHead } from "./TitleBar";
import { useChatField } from "./useChat";

// Ages and the "recently done" window move on while the page is open.
const TICK_MS = 30_000;
// Allow and Deny take no press this soon after they appear: a click meant for the tile under the
// pointer must not answer a question that just came up there.
const ARM_MS = 400;

const KNOT_LABEL: Record<TileState, string> = {
  waiting: "Waiting for you", running: "Working", queued: "Queued", done: "Done", failed: "Stopped with an error", idle: "Idle",
};

function useNow(): Signal<number> {
  const now = useSignal(Date.now());
  useEffect(() => {
    const t = setInterval(() => { now.value = Date.now(); }, TICK_MS);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** A chat from the overview: a click opens it, with Cmd or Ctrl beside the chat that was open. */
function openFrom(e: MouseEvent, id: string): void {
  if (commandKey(e) && canOpenBeside(id)) {
    page.value = "chat";
    openBeside(id);
    return;
  }
  void openChat(id);
}

/**
 * Every chat that works, waits for you or just finished, as a tile: its knot, title, who works in
 * it and where, its newest step, its to-dos and a question it waits on, with Allow and Deny right
 * there. A coordinator's threads stand together under it.
 */
export function Overview(): JSX.Element {
  const enter = usePageIn();
  const clock = useNow();
  const now = clock.value;
  // Only where each chat stands decides the groups: read in a computed line, so a streamed chunk
  // that changes none of it renders nothing here.
  const states = useComputed(() => JSON.stringify(chats.value.map((c) => [c.id, stateNow(c, clock.value)])));
  const stateOf = new Map(JSON.parse(states.value) as Array<[string, TileState]>);
  const groups = overviewGroups(chats.value, (c) => stateOf.get(c.id) ?? "idle");
  const count = (k: OverviewGroup["kind"]) => groups.filter((g) => g.kind === k).reduce((n, g) => n + g.items.length, 0);
  const inThreads = groups.filter((g) => g.kind === "threads").flatMap((g) => g.items);
  const waiting = count("waiting") + inThreads.filter((x) => x.state === "waiting").length;
  const running = count("running") + inThreads.filter((x) => x.state === "running").length;
  const summary = [waiting ? `${waiting} waiting` : "", running ? `${running} working` : ""].filter(Boolean).join(", ");
  let i = 0;
  return (
    <section class={`chat overview${enter}`} aria-label="Overview">
      <PageHead>
        <div class="chat-head-title" data-tauri-drag-region>
          <h1 data-tauri-drag-region>Overview</h1>
          {summary ? <span class="chat-head-folder" data-tauri-drag-region>{summary}</span> : null}
        </div>
        <div class="chat-head-tools" data-tauri-drag-region>
          <button type="button" class="icon-button" aria-label="Close overview" title={`Close overview (${keyLabel("O", true)})`} onClick={() => (page.value = "chat")}>
            <Icon name="x" />
          </button>
        </div>
      </PageHead>
      {groups.length === 0 ? (
        <div class="empty">
          <Ghost word="Overview" />
          <p class="empty-line">Nothing is running. Chats that work, wait for you or just finished show here.</p>
          <div class="empty-examples">
            <button type="button" class="example example-icon" onClick={() => void startNewChat()}><Icon name="plus" /> New chat</button>
          </div>
        </div>
      ) : (
        <div class="scroll">
          <div class="ov-page">
            {groups.map((g) => (
              <section key={g.key} class={`ov-group is-${g.kind}`} aria-label={g.kind === "threads" ? `Threads of ${g.name}` : g.name}>
                <h2 class="ov-group-name">
                  {g.kind === "threads" ? <><Icon name="thread" size={12} /><span>{g.name}</span><span class="ov-group-count">{g.items.length - 1} threads</span></> : g.name}
                </h2>
                <ul class="ov-tiles">
                  {g.items.map((x, k) => (
                    <OverviewTile key={x.chat.id} chat={x.chat} state={x.state} now={now} index={i++} lead={g.kind === "threads" && k === 0} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

const pickStep = (s: ChatState) => lastStep(s.items);
const pickTodos = (s: ChatState) => {
  const p = todoProgress(s.items);
  return p ? `${p.done}/${p.total}` : "";
};
const pickAsk = (s: ChatState) => {
  const q = quickAsk(s);
  return q ? JSON.stringify(q) : "";
};

/** One chat's tile. The whole tile opens the chat; Allow and Deny answer its question in place. */
function OverviewTile({ chat, state, now, index, lead }: { chat: ChatSummary; state: TileState; now: number; index: number; lead: boolean }): JSX.Element {
  const step = useChatField(chat.id, pickStep);
  const todos = useChatField(chat.id, pickTodos);
  const askRaw = useChatField(chat.id, pickAsk);
  const ask = askRaw ? (JSON.parse(askRaw) as NonNullable<ReturnType<typeof quickAsk>>) : null;
  const [done, total] = todos ? todos.split("/").map(Number) : [0, 0];
  const where = whereOf(chat);
  const branch = chat.worktree?.branch ?? null;
  const meta = [whoOf(chat, models.value?.current ?? null), where, branch].filter(Boolean) as string[];
  // When the question came up: Allow and Deny wait a moment before they take a press.
  const askedAt = useRef(0);
  const [armed, setArmed] = useState(true);
  useEffect(() => {
    if (!askRaw) return;
    askedAt.current = Date.now();
    setArmed(false);
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(t);
  }, [askRaw]);
  const answer = (optionId: string) => {
    if (Date.now() - askedAt.current < ARM_MS) return;
    answerPermissionIn(chat.id, optionId);
  };
  const label = `${chat.title}, ${KNOT_LABEL[state].toLowerCase()}`;
  return (
    <li class={`ov-tile is-${state}${lead ? " is-lead" : ""}`} style={{ "--i": Math.min(index, 12) }} data-chat={chat.id}>
      <button
        type="button" class="ov-open" aria-label={label}
        title={`Open the chat. ${keyLabel("Click")} opens it beside the open one.`}
        onClick={(e) => openFrom(e, chat.id)}
      >
        <span class={`ov-knot is-${state}`} role="img" aria-label={KNOT_LABEL[state]} />
        <span class="ov-title">{chat.title}</span>
        <span class="ov-age micro">{state === "running" || state === "waiting" || state === "queued" ? KNOT_LABEL[state].toLowerCase() : age(chat.updatedAt, now)}</span>
      </button>
      <p class="ov-meta micro">{meta.map((m, k) => <span key={k} class={k === 2 ? "ov-branch" : undefined}>{m}</span>)}</p>
      {/* A question shows its step below, with the answer. */}
      {step && !ask ? <p class="ov-step">{step}</p> : null}
      {total ? (
        <div class="ov-todos">
          <span class="ov-bar" aria-hidden="true"><span class="ov-bar-fill" style={{ transform: `scaleX(${done / total})` }} /></span>
          <span class="micro">{done} of {total} to-dos</span>
        </div>
      ) : null}
      {ask ? (
        <div class="ov-ask" role="group" aria-label={`Permission: ${ask.title}`}>
          <p class="ov-ask-title"><span class="micro">Wants to</span> {ask.title}</p>
          {ask.allow && ask.deny ? (
            <div class="ov-ask-actions">
              <button type="button" class="button-primary" disabled={!armed} onClick={() => answer(ask.allow!.optionId)}>Allow</button>
              <button type="button" class="button-quiet" disabled={!armed} onClick={() => answer(ask.deny!.optionId)}>Deny</button>
            </div>
          ) : (
            <p class="ov-ask-note">Open the chat to answer.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}
