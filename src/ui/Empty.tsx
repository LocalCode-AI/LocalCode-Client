import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { AgentKind } from "../acp/types";
import { agentKinds, send } from "../state/app";
import { AGENT_NAMES, AGENT_ORDER } from "../state/group";
import { startAgentChat, startProjectChat, startQuickChat } from "./actions";
import { Icon } from "./Icon";
import { BranchSwitch } from "./Branch";

const EXAMPLES = [
  "Explain how this project is structured",
  "Find and fix failing tests",
  "Review my uncommitted changes",
];

// The ghost word's face and tracking, as in .ghost-word (chat.css), for measuring it.
const GHOST_FONT = '400 100px "Instrument Serif"';
const GHOST_TRACKING = -0.03;
const GHOST_EM_PER_LETTER = 0.36;

/**
 * A word set edge to edge behind an empty state, in the display serif at a few percent of the
 * foreground: decorative only. Its width per 1 px of type (--fit) is measured once the font is
 * there, on a canvas so the page never has to lay out for it; CSS then sizes it to the area, so a
 * resize needs no script. Until then the word takes a typical width (the default --fit).
 */
export function Ghost({ word }: { word: string }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let gone = false;
    const fonts = document.fonts;
    if (!fonts?.load) return;
    void fonts.load(GHOST_FONT, word).then(() => {
      const g = document.createElement("canvas").getContext("2d");
      if (gone || !g || !ref.current) return;
      g.font = GHOST_FONT;
      const w = g.measureText(word).width + GHOST_TRACKING * 100 * [...word].length;
      if (w > 0) ref.current.style.setProperty("--fit", (w / 100).toFixed(3));
    }, () => { /* the default width stands */ });
    return () => { gone = true; };
  }, [word]);
  // Until measured: the face's typical width per letter, so the word barely moves when it lands.
  const guess = ([...word].length * GHOST_EM_PER_LETTER).toFixed(3);
  return <div class="ghost" aria-hidden="true"><span ref={ref} class="ghost-word" style={{ "--fit": guess }}>{word}</span></div>;
}

/** "What can I help with?", word by word: each word its own box, so it can blur in on its own. */
function Greeting(): JSX.Element {
  return <h2 class="greeting"><span class="gw">What</span> <span class="gw">can</span> <span class="gw">I</span> <em class="gw">help</em> <span class="gw">with?</span></h2>;
}

/**
 * A new project chat: what it is for and three ways to start. With `agent`, a chat with that agent.
 * A LocalCode chat (`id`) in a git repository also offers to work on a separate branch.
 */
export function Empty({ folder, path, agent, id }: { folder: string; path: string; agent?: AgentKind; id?: string }): JSX.Element {
  const who = agent ? agentName(agent) : "LocalCode";
  return (
    <div class="empty">
      <Ghost word={folder} />
      <Greeting />
      <p class="empty-line" title={path}>{`Ask ${who} to build, fix or explain something in this folder.`}</p>
      <div class="empty-examples">
        {EXAMPLES.map((e) => (
          <button key={e} type="button" class="example" onClick={() => void send(e)}>{e}</button>
        ))}
      </div>
      {id && !agent ? <BranchSwitch id={id} /> : null}
    </div>
  );
}

/** A new quick chat: only the greeting; the composer stands right under it (ChatView). */
export function QuickEmpty(): JSX.Element {
  return (
    <div class="empty empty-quick">
      <Ghost word="LocalCode" />
      <Greeting />
    </div>
  );
}

/** The Chat area with no chat open. */
export function ChatHome(): JSX.Element {
  return (
    <div class="empty">
      <Ghost word="LocalCode" />
      <Greeting />
      <p class="empty-line">Ask anything, no project folder needed. LocalCode only sees what you send it here.</p>
      <div class="empty-examples">
        <button type="button" class="example example-icon" onClick={() => void startQuickChat()}>
          <Icon name="plus" /> New chat
        </button>
      </div>
    </div>
  );
}

export const agentName = (kind: AgentKind) => agentKinds.value.find((k) => k.kind === kind)?.title ?? AGENT_NAMES[kind];

/** The Agents area with no chat open: every agent, whether it is installed, and a chat with it. */
export function AgentsHome(): JSX.Element {
  const kinds = agentKinds.value;
  return (
    <div class="empty">
      <Ghost word="Agents" />
      <p class="empty-line">Chat with other coding agents right here. LocalCode starts them in a folder you pick, and they ask you before they change anything.</p>
      {kinds.length === 0 ? (
        <p class="empty-line empty-note">This LocalCode agent is too old for chats with other agents. Update it to use them.</p>
      ) : (
        <ul class="agent-cards">
          {AGENT_ORDER.map((kind, i) => {
            const info = kinds.find((k) => k.kind === kind);
            if (!info) return null;
            return (
              <li key={kind} class={`agent-card${info.available ? "" : " is-missing"}`} style={{ "--i": i }}>
                <span class={`agent-mark agent-${kind}`} aria-hidden="true" />
                <span class="agent-card-name">{info.title}</span>
                <span class="agent-card-state micro">{info.available ? "ready" : "not installed"}</span>
                {info.available ? null : <span class="agent-card-setup">{info.setup}</span>}
                <button type="button" class="example example-icon" disabled={!info.available} onClick={() => void startAgentChat(kind)}>
                  <Icon name="plus" /> New chat
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The Code area with no chat open. */
export function NoChat(): JSX.Element {
  return (
    <div class="empty">
      <Ghost word="LocalCode" />
      <p class="empty-line">Open a chat on the left or start a new one in a project folder.</p>
      <div class="empty-examples">
        <button type="button" class="example example-icon" onClick={() => void startProjectChat()}>
          <Icon name="plus" /> New chat
        </button>
      </div>
    </div>
  );
}
