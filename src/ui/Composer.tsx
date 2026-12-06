import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AgentKind, AvailableCommand, ChatKind } from "../acp/types";
import { activeId, cancel, chatCommands, chats, completeFiles, noteInActiveChat, page, queueSend, send } from "../state/app";
import { steer } from "../state/queue";
import { commandKey, keyLabel } from "../keys";
import { thinkingOption, type ChatState } from "../state/chat";
import { attachmentKey, attachmentName, attachments, addAttachments, composerFill, draftOf, focusComposer, headerPicker, keepDraft, ownsFiles, releaseFiles, takeFiles } from "../state/ui";
import { exportChat, startAgentChat, startProjectChat, startQuickChat } from "./actions";
import { pickFiles } from "./files";
import { agentName } from "./Empty";
import { Icon } from "./Icon";
import { CountUp, motionEase, motionMs, motionOff, Roll, Swap, useLeaving, useMagnet } from "./motion";
import { Picker, pickerKey, type PickItem } from "./Picker";
import { useChatField } from "./useChat";
import { ContextMeter } from "./ContextMeter";
import { UsageRing } from "./UsageRing";
import { AcceptEditsChip } from "./AcceptEdits";
import { toggleContext } from "../state/context";
import { openUsage } from "../state/usage";
import { terminalAvailable } from "../state/terminal";
import { toggleChatTerminal } from "./Terminal";
import { askBtw, btwCommand } from "../state/btw";
import { forkChat, forkCommand } from "../state/fork";
import { composerInsert, composerShows, showNote, withBlock } from "../state/ui";
import { voiceTarget } from "../state/voice";
import { VoiceButton } from "./VoiceButton";

interface AppCommand { name: string; description: string; run: () => void }

/**
 * The app's own commands; a quick chat has no modes and no folder to start over in, and a chat with
 * another agent has that agent's model and modes, not LocalCode's.
 */
function appCommands(cwd: string, kind: ChatKind, agent?: AgentKind, chatId?: string, canThink = false): AppCommand[] {
  if (agent) {
    return [
      { name: "new", description: "Start a new chat with this agent", run: () => void startAgentChat(agent) },
      { name: "settings", description: "Open settings", run: () => { page.value = "settings"; } },
      { name: "export", description: "Save this chat as Markdown", run: () => void exportChat() },
      { name: "clear", description: "Start over with this agent in this folder", run: () => void startAgentChat(agent, cwd) },
    ];
  }
  const code = kind === "code";
  return [
    { name: "new", description: "Start a new chat", run: () => void (code ? startProjectChat() : startQuickChat()) },
    { name: "settings", description: "Open settings", run: () => { page.value = "settings"; } },
    { name: "model", description: "Switch the model", run: () => { headerPicker.value = "model"; } },
    ...(code ? [{ name: "mode", description: "Switch between build, plan and debug", run: () => { headerPicker.value = "mode"; } }] : []),
    ...(canThink ? [{ name: "think", description: "Thinking on or off for this chat", run: () => { headerPicker.value = "thinking"; } }] : []),
    { name: "export", description: "Save this chat as Markdown", run: () => void exportChat() },
    ...(chatId ? [{ name: "context", description: "Show what fills the context window", run: () => toggleContext(chatId) }] : []),
    { name: "usage", description: "Tokens, models, speed and tools, counted on this computer", run: () => openUsage() },
    ...(code && chatId && terminalAvailable() ? [{ name: "terminal", description: "Open a terminal in this chat's folder", run: () => toggleChatTerminal(chatId) }] : []),
    code
      ? { name: "clear", description: "Start over in a new chat in this folder", run: () => void startProjectChat(cwd) }
      : { name: "clear", description: "Start over in a new chat", run: () => void startQuickChat() },
  ];
}

const NO_COMMANDS: AvailableCommand[] = [];

type Menu =
  | { kind: "file"; start: number; end: number; query: string; items: PickItem[]; active: number }
  | { kind: "command"; query: string; items: PickItem[]; active: number };

const FILE_DELAY_MS = 80;
const MAX_SHARE = 0.4;

const pickRunning = (s: ChatState) => s.running;
const pickUsage = (s: ChatState) => s.usage;
const hasThinking = (s: ChatState) => !!thinkingOption(s);

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

/**
 * `kind` "chat": a quick chat, with no @ file completion. `centred`: it stands under the greeting
 * of an empty quick chat, and the first message sends it down to its dock. `chatId`: the chat of a
 * column beside others (split view); without it, the open chat.
 */
export function Composer({ cwd, kind = "code", agent, centred = false, chatId }: { cwd: string; kind?: ChatKind; agent?: AgentKind; centred?: boolean; chatId?: string }): JSX.Element {
  const id = chatId ?? activeId.value!;
  // Beside other chats only the focused one is the open chat: it alone takes the focus, the
  // window's files and the composer's commands.
  const active = id === activeId.value;
  // This composer, as the holder of the window's files (state/ui.ts).
  const me = useRef({}).current;
  const running = useChatField(id, pickRunning);
  // A LocalCode chat takes messages while it works: Enter queues one, the command key with Enter
  // steers the running turn. A chat with another agent waits for its turn to end.
  const queueing = running && !agent;
  const usageNow = useChatField(id, pickUsage);
  // /think, for a model that can be told to think or not.
  const canThink = useChatField(id, hasThinking);
  const [text, setText] = useState(() => draftOf(id).text);
  const textNow = useRef(text);
  textNow.current = text;
  // The chat on screen now: a send waits while its chat loads, and the user may have moved on.
  const shownId = useRef(id);
  shownId.current = id;
  const [menu, setMenu] = useState<Menu | null>(null);
  const [focused, setFocused] = useState(false);
  // The textarea's own height, which the wrapper around it follows with a transition.
  const [fieldHeight, setFieldHeight] = useState<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const sendSlot = useRef<HTMLSpanElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  // Bumped when the field goes from empty to having text: the send button's ring of light plays once.
  const [ring, setRing] = useState(0);
  useMagnet(sendSlot, sendButton, dock);
  const fileTimer = useRef<number | undefined>(undefined);
  const fileAsk = useRef(0);
  const commands = appCommands(cwd, kind, agent, id, canThink);
  // This chat's own commands from the agent (a quick chat lists fewer).
  const agentCommands = chatCommands.value.get(id) ?? NO_COMMANDS;
  // Read either way, so this composer hears when the files become its own.
  const allFiles = attachments.value;
  const files = ownsFiles(id) ? allFiles : draftOf(id).files;
  const wrap = useRef<HTMLDivElement>(null);
  const centredAt = useCentredMove(wrap, id, centred);

  // Draft and files belong to one chat: leaving it keeps them, coming back brings them back.
  // A new chat starts with an empty, focused composer.
  useEffect(() => {
    const draft = draftOf(id);
    setText(draft.text);
    setMenu(null);
    if (active) area.current?.focus();
    return () => {
      const mine = ownsFiles(id, me);
      keepDraft(id, textNow.current, mine ? attachments.value : draftOf(id).files);
      if (mine) releaseFiles(me);
    };
  }, [id]);
  // The files waiting to go are the open chat's; a column that gets the focus takes its own back.
  useEffect(() => { if (active) takeFiles(id, me); }, [id, active]);
  useEffect(() => { if (focusComposer.value && active) area.current?.focus(); }, [focusComposer.value]);
  // A message rewound back into this chat: it is the draft now, caret at its end, ready to edit.
  useEffect(() => {
    const fill = composerFill.value;
    if (!fill || fill.chatId !== id) return;
    composerFill.value = null;
    setText(fill.text);
    if (ownsFiles(id)) attachments.value = fill.files;
    const el = area.current;
    if (el) { el.focus(); el.setSelectionRange(fill.text.length, fill.text.length); }
  }, [composerFill.value, id]);
  useEffect(() => () => clearTimeout(fileTimer.current), []);
  // A selection from the terminal: on lines of its own at the caret, the caret after it (state/ui.ts).
  useEffect(() => composerShows(id), [id]);
  useEffect(() => {
    const ins = composerInsert.value;
    if (!ins || ins.chatId !== id) return;
    composerInsert.value = null;
    const el = area.current;
    const cur = textNow.current;
    const from = el ? Math.min(el.selectionStart, cur.length) : cur.length;
    const to = el ? Math.min(el.selectionEnd, cur.length) : cur.length;
    const next = withBlock(cur, from, to, ins.text);
    textNow.current = next.text;
    setCaret(next.text, next.caret);
  }, [composerInsert.value, id]);
  // Dictation's text lands at the caret (state/voice.ts), with a space on either side where needed.
  useEffect(() => voiceTarget(id, (words) => {
    const el = area.current;
    const cur = textNow.current;
    const from = el ? Math.min(el.selectionStart, cur.length) : cur.length;
    const to = el ? Math.min(el.selectionEnd, cur.length) : cur.length;
    const before = cur.slice(0, from);
    const after = cur.slice(to);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    const next = before + lead + words + trail + after;
    textNow.current = next;
    setCaret(next, (before + lead + words).length);
  }), [id]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    const h = Math.min(el.scrollHeight, Math.round(window.innerHeight * MAX_SHARE));
    el.style.height = `${h}px`;
    setFieldHeight(h);
  }, [text]);

  const commandItems = (query: string): PickItem[] => {
    const q = query.toLowerCase();
    const own = commands.map((c) => ({ id: c.name, label: `/${c.name}`, hint: c.description, mono: true }));
    const names = new Set(commands.map((c) => c.name));
    const agent = agentCommands
      .filter((c) => !names.has(c.name))
      .map((c) => ({ id: c.name, label: `/${c.name}`, hint: c.description, mono: true }));
    return [...agent, ...own].filter((c) => c.id.toLowerCase().includes(q));
  };

  const lookFiles = (start: number, end: number, query: string) => {
    clearTimeout(fileTimer.current);
    const ask = ++fileAsk.current;
    fileTimer.current = window.setTimeout(async () => {
      const paths = await completeFiles(cwd, query);
      if (ask !== fileAsk.current) return;
      setMenu({ kind: "file", start, end, query, active: 0, items: paths.map((p) => ({ id: p, label: p, mono: true })) });
    }, FILE_DELAY_MS);
  };

  /** Opens, updates or closes the @ and / lists from the text before the caret. */
  const update = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const slash = /^\/(\S*)$/.exec(before);
    if (slash) {
      fileAsk.current++;
      setMenu({ kind: "command", query: slash[1], items: commandItems(slash[1]), active: 0 });
      return;
    }
    // A quick chat has no folder to complete files from.
    const at = kind === "code" ? /(^|\s)@([^\s@]*)$/.exec(before) : null;
    if (at) {
      const start = caret - at[2].length - 1;
      lookFiles(start, caret, at[2]);
      return;
    }
    fileAsk.current++;
    setMenu(null);
  };

  const setCaret = (value: string, pos: number) => {
    setText(value);
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(pos, pos); });
  };

  const pick = (it: PickItem) => {
    if (!menu) return;
    if (menu.kind === "file") {
      const insert = `@${it.id} `;
      const next = text.slice(0, menu.start) + insert + text.slice(menu.end);
      setMenu(null);
      setCaret(next, menu.start + insert.length);
      return;
    }
    setMenu(null);
    const own = commands.find((c) => c.name === it.id);
    if (own) { setText(""); own.run(); return; }
    const cmd = agentCommands.find((c) => c.name === it.id);
    if (cmd && !cmd.input && !running) { setText(""); void send(`/${cmd.name}`); return; }
    setCaret(`/${it.id} `, it.id.length + 2);
  };

  /** The message is on its way: the draft it came from goes, unless it changed since. */
  const sent = (from: string, value: string, blocks: typeof files) => () => {
    if (shownId.current === from) {
      setText((cur) => (cur.trim() === value ? "" : cur));
      attachments.value = attachments.value.filter((b) => !blocks.includes(b));
    }
    // Leaving the chat or the page kept the draft, with the message that is on its way now.
    const kept = draftOf(from);
    keepDraft(from, kept.text.trim() === value ? "" : kept.text, kept.files.filter((b) => !blocks.includes(b)));
  };

  const submit = () => {
    const value = text.trim();
    if ((running && !queueing) || (!value && files.length === 0)) return;
    const own = /^\/(\S+)$/.exec(value);
    const cmd = own && commands.find((c) => c.name === own[1]);
    if (cmd) { setText(""); cmd.run(); return; }
    // A side question and a fork are the app's own: neither goes to the chat as a message.
    if (!agent) {
      const aside = btwCommand(value);
      if (aside !== null) { setText(""); void askBtw(id, aside); return; }
      const fork = forkCommand(value);
      if (fork) {
        if ("error" in fork) { showNote(fork.error, 4000); return; }
        setText("");
        void forkChat(id, { ...(fork.message ? { turn: fork.message - 1 } : {}), worktree: fork.worktree });
        return;
      }
    }
    const blocks = files;
    setRing(0);
    // While it works the message waits for the turn to end (QueueBar shows it until then).
    if (queueing) { void queueSend(id, value, blocks, sent(id, value, blocks)); return; }
    centredAt();
    // Cleared only once the message is on its way; a refused send keeps the draft.
    void send(value, blocks, sent(id, value, blocks));
  };

  /** Into the running turn: the agent gets it before its next step. Files only go with a queued message. */
  const steerNow = () => {
    const value = text.trim();
    if (!queueing || !value) return;
    if (files.length) { noteInActiveChat("Files go with a queued message, not a steer. Enter queues it.", "info"); return; }
    const from = id;
    void steer(from, value).then((r) => {
      if (r === "steered") sent(from, value, [])();
      // The turn ended meanwhile: it goes out as a message of its own.
      else if (r === "idle") void send(value, [], sent(from, value, []));
      else noteInActiveChat(`Could not steer: ${r.error}`, "error");
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (menu) {
      const done = pickerKey(
        e, menu.items.length, menu.active, (active) => setMenu({ ...menu, active }),
        () => pick(menu.items[menu.active]), () => setMenu(null),
      );
      if (done) return;
    }
    // Escape (stop) is a window shortcut, see keys.ts.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (queueing && commandKey(e)) steerNow();
      else submit();
    }
  };

  const usage = usageNow && usageNow.size > 0 ? usageNow : null;
  const share = usage ? Math.min(1, usage.used / usage.size) : 0;
  const canSend = !running && (text.trim() !== "" || files.length > 0);
  const hasDraft = text.trim() !== "" || files.length > 0;
  const title = chats.value.find((c) => c.id === id)?.title;
  const list = useLeaving(menu);

  return (
    <div class="composer-wrap" ref={wrap}>
      {usage ? (
        <div class="usage" title={`${tokens(usage.used)} of ${tokens(usage.size)} tokens of context used`}>
          <div class={`usage-fill${share >= 0.95 ? " is-full" : share >= 0.8 ? " is-high" : ""}`} style={{ transform: `scaleX(${share})` }} />
        </div>
      ) : null}
      <div ref={dock} class={`composer${focused ? " is-focused" : ""}`} onClick={(e) => { if (e.target === e.currentTarget) area.current?.focus(); }}>
        {files.length ? (
          <div class="chips">
            {files.map((f) => (
              <span key={attachmentKey(f)} class="chip">
                <span class="chip-name">{attachmentName(f)}</span>
                <button
                  type="button" class="chip-remove" aria-label={`Remove ${attachmentName(f)}`} title="Remove"
                  onClick={() => (attachments.value = attachments.value.filter((x) => x !== f))}
                >
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div class="composer-field" style={fieldHeight === null ? undefined : { height: `${fieldHeight}px` }}>
          <textarea
            ref={area} rows={1} value={text} placeholder={queueing ? "Queue a message…" : `Ask ${agent ? agentName(agent) : "LocalCode"}…`} aria-label={title ? `Message in ${title}` : "Message"}
            onInput={(e) => {
              const el = e.currentTarget;
              if (!textNow.current.trim() && el.value.trim() && !running) setRing((n) => n + 1);
              setText(el.value);
              update(el.value, el.selectionStart);
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); setMenu(null); }}
          />
        </div>
        <div class="composer-bar">
          <span class="composer-tools">
            <button
              type="button" class="icon-button" aria-label="Attach files" title="Attach files"
              onClick={() => void pickFiles().then(addAttachments)}
            >
              <Icon name="paperclip" />
            </button>
            <VoiceButton chatId={id} />
          </span>
          <div class="composer-send">
            {/* While it works: what is typed waits for the turn (Queue), or goes into it (Steer). */}
            {queueing ? (
              <span class={`queue-actions${hasDraft ? " is-shown" : ""}`} inert={!hasDraft || undefined}>
                <button type="button" class="queue-action" onClick={submit} title="It goes out when this turn ends">
                  Queue <kbd>Enter</kbd>
                </button>
                <button
                  type="button" class="queue-action" onClick={steerNow} disabled={files.length > 0}
                  title={files.length > 0 ? "Files go with a queued message, not a steer" : "The agent gets it before its next step"}
                >
                  Steer <kbd>{keyLabel("Enter")}</kbd>
                </button>
              </span>
            ) : null}
            {/* Accept edits, as in Claude Code: only in a LocalCode chat with a folder. */}
            {kind === "code" && !agent ? <AcceptEditsChip chatId={id} /> : null}
            {/* What LocalCode used today against your usual day; a click shows the week and the month. */}
            <UsageRing openUsage={openUsage} />
            {/* The token counter opens what fills the context; a chat with another agent has no breakdown. */}
            {agent ? (usage ? (
              <span class="usage-label micro" title={`${tokens(usage.used)} of ${tokens(usage.size)} tokens of context used`}>
                <CountUp value={usage.used} format={tokens} /> / {tokens(usage.size)}
              </span>
            ) : null) : <ContextMeter chatId={id} usage={usage} />}
            {/* One button that turns into Stop while a task runs; the slot stays put while the button leans. */}
            <span class="send-slot" ref={sendSlot}>
              <button
                ref={sendButton} type="button" class={`send-button${running ? " is-stop" : ""}`}
                aria-label={running ? "Stop" : "Send"} title={running ? "Stop (Esc)" : "Send (Enter)"}
                disabled={!running && !canSend} onClick={running ? cancel : submit}
              >
                <Swap onIs={running} off={<Roll><Icon name="arrow-up" /></Roll>} on={<Icon name="stop" />} />
                {/* Gone once played, so no layer of it stays behind; a message sent cuts it short (the
                    button is Stop then, and the ring belongs to the first character, not to sending). */}
                {ring && !running ? (
                  <span key={ring} class="send-ring" aria-hidden="true" onAnimationEnd={(e) => { if (e.animationName === "ring-fade") setRing(0); }} />
                ) : null}
              </button>
            </span>
          </div>
        </div>
        {list.shown ? (
          <Picker
            items={list.shown.items} active={list.shown.active} onActive={(active) => setMenu({ ...list.shown!, active })}
            onPick={pick} onClose={() => setMenu(null)} place="above" class={list.shown.kind === "command" ? "picker-commands" : undefined}
            label={list.shown.kind === "file" ? "Files" : "Commands"}
            empty={list.shown.kind === "file" ? "No matching files" : "No matching commands"}
            leaving={list.leaving} onAnimationEnd={list.onAnimationEnd}
          />
        ) : null}
      </div>
    </div>
  );
}

interface Greeting { el: HTMLElement; box: DOMRect; view: DOMRect }

/**
 * The composer of an empty quick chat stands in the middle, under the greeting. When the first
 * message goes out it moves down to its dock, from where it stood to where it lands, and the
 * greeting fades out where it stood. Returns a function that takes their places right now, for the
 * moment of sending (a resize since the last render moves them too).
 */
function useCentredMove(wrap: { current: HTMLDivElement | null }, id: string, centred: boolean): () => void {
  // Where it stood (offsetTop: its place, whatever its entrance is doing), in which chat, and the greeting.
  const from = useRef<{ id: string; top: number; greeting: Greeting | null } | null>(null);
  const take = () => {
    const el = wrap.current;
    if (!centred || !el) return;
    const view = el.closest<HTMLElement>(".chat");
    const greeting = view?.querySelector<HTMLElement>(".empty-quick");
    from.current = {
      id, top: el.offsetTop,
      greeting: view && greeting ? { el: greeting, box: greeting.getBoundingClientRect(), view: view.getBoundingClientRect() } : null,
    };
  };
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    if (centred) { take(); return; }
    const was = from.current;
    from.current = null;
    // Only the same chat leaving its empty state; another chat switched to has its own entrance.
    if (!was || was.id !== id || motionOff() || typeof el.animate !== "function") return;
    if (was.greeting) fadeGreeting(was.greeting);
    const dy = was.top - el.offsetTop;
    if (Math.abs(dy) < 1) return;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: motionMs("--dur-3"), easing: motionEase("--spring") });
  });
  return take;
}

/**
 * The greeting is gone from the view with the first message; a copy of it, laid over the view where
 * it stood (its ghost word sized to the view, as on screen), fades out and is then removed.
 */
function fadeGreeting({ el, box, view }: Greeting): void {
  const out = document.createElement("div");
  out.className = "greeting-out";
  out.setAttribute("aria-hidden", "true");
  out.inert = true;
  Object.assign(out.style, { left: `${view.left}px`, top: `${view.top}px`, width: `${view.width}px`, height: `${view.height}px` });
  const copy = el.cloneNode(true) as HTMLElement;
  // Placed by margins, so the copy is not the ghost word's box.
  Object.assign(copy.style, { margin: "0", marginTop: `${box.top - view.top}px`, marginLeft: `${box.left - view.left}px`, width: `${box.width}px`, height: `${box.height}px` });
  out.append(copy);
  document.body.append(out);
  const fade = out.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motionMs("--dur-2"), easing: motionEase("--ease-in"), fill: "forwards" });
  const gone = () => out.remove();
  fade.addEventListener("finish", gone);
  fade.addEventListener("cancel", gone);
}
