import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ErrorCode } from "../acp/types";
import { page } from "../state/app";
import { showNote } from "../state/ui";
import type { Item } from "../state/chat";
import { copyText } from "./actions";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { Collapse, Swap } from "./motion";
import type { AssistantItem } from "./turns";

// Memoized like the turns around them: items never change in place, so the same item draws the same.
export const UserMessage = memo(UserMessageImpl);
export const AssistantStep = memo(AssistantStepImpl);
export const NoticeLine = memo(NoticeLineImpl);

/** `onRewind`: your message in a LocalCode chat, which can go back to before it ("Rewind to here"). */
function UserMessageImpl({ item, onRewind, asking }: {
  item: Extract<Item, { type: "user" }>; onRewind?: (itemId: string, button: HTMLElement) => void; asking?: boolean;
}): JSX.Element {
  return (
    <div class="user">
      {item.from !== undefined ? <span class="user-from">{item.from ? `From ${item.from}` : "From another agent"}</span> : null}
      {onRewind ? (
        <div class="user-row">
          <div class={`user-actions${asking ? " is-open" : ""}`}>
            <button
              type="button" class="icon-button rewind-button" aria-label="Rewind to here" title="Rewind to here"
              aria-haspopup="menu" aria-expanded={asking ? true : undefined}
              onClick={(e) => onRewind(item.id, e.currentTarget)}
            >
              <Icon name="rewind" />
            </button>
          </div>
          <div class="user-text">{item.text}</div>
        </div>
      ) : (
        <div class="user-text">{item.text}</div>
      )}
    </div>
  );
}

/** Agent text on the thread; the turn's answer also gets the corner tick and its actions. */
function AssistantStepImpl({ item, answer, live, onRetry }: {
  item: AssistantItem; answer: boolean; live: boolean; onRetry?: () => void;
}): JSX.Element | null {
  // Text that starts as the answer of a running turn opens word by word; decided once, so the
  // words keep their spans (and their place) after the turn ends.
  const [words] = useState(live && answer);
  const hasText = item.text.trim() !== "";
  if (!hasText && !item.thought) return null;
  return (
    <div class={`step step-text${answer ? " step-answer" : ""}`}>
      {item.thought ? <Thinking text={item.thought} live={live && !hasText} /> : null}
      {hasText ? <Markdown text={item.text} streaming={live} words={words} /> : null}
      {answer && !live ? <AnswerActions text={item.text} onRetry={onRetry} /> : null}
    </div>
  );
}

function Thinking({ text, live }: { text: string; live: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div class={`thinking${open ? " is-open" : ""}`}>
      <button type="button" class="thinking-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron-right" size={14} />
        <span class={live ? "sweep" : undefined}>Thinking</span>
      </button>
      <Collapse open={open}><div class="thinking-text">{text.trim()}</div></Collapse>
    </div>
  );
}

// The check holds this long, then cross-fades back to the copy icon.
const COPIED_MS = 1200;

function AnswerActions({ text, onRetry }: { text: string; onRetry?: () => void }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    if (!(await copyText(text))) return showNote("Could not copy");
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div class="answer-actions">
      <button type="button" class="icon-button" aria-label={copied ? "Copied" : "Copy"} title={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
        <Swap onIs={copied} off={<Icon name="copy" />} on={<Icon name="check" />} />
      </button>
      {onRetry ? (
        <button type="button" class="icon-button retry-button" aria-label="Retry" title="Retry" onClick={onRetry}>
          <Icon name="retry" />
        </button>
      ) : null}
    </div>
  );
}

// What the user can do about an error the agent could name.
const ERROR_HINT: Partial<Record<ErrorCode, string>> = {
  provider_unreachable: "Start your model server, or pick another provider in Settings.",
  model_not_found: "Pick an installed model in Settings.",
};

function NoticeLineImpl({ item }: { item: Extract<Item, { type: "notice" }> }): JSX.Element {
  const hint = item.tone === "error" && item.code ? ERROR_HINT[item.code] : undefined;
  return (
    <div class={`step step-notice notice-${item.tone}`} role={item.tone === "error" ? "alert" : undefined}>
      <span class="notice-title">{item.text}</span>
      {hint ? (
        <span class="notice-hint">
          {hint}
          <button type="button" class="text-button" onClick={() => (page.value = "settings")}>Open settings</button>
        </span>
      ) : null}
    </div>
  );
}
