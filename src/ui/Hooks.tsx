import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import type { HookView } from "../acp/types";
import { activeId, chats } from "../state/app";
import { chatKind } from "../state/group";
import { hooks, hooksError, hookScope, loadHooks } from "../state/hooks";
import { inTauri } from "./files";

// Settings > Integrations > Hooks: the hooks the agent runs, listed like the trusted folders.
// They are edited in the files; "Open file" opens the user's config.

/** The open chat's folder; null for a quick chat or no chat. */
function openFolder(): string | null {
  const chat = chats.value.find((c) => c.id === activeId.value);
  return chat && chatKind(chat) !== "chat" ? chat.cwd : null;
}

/** The row's control: opens config.json, where the user's hooks live. */
export function HooksAction({ setError }: { setError: (e: string | null) => void }): JSX.Element {
  const file = hooks.value?.userFile;
  const open = async () => {
    if (!file) return;
    if (!inTauri()) return setError("Opening files needs the desktop app.");
    setError(null);
    try {
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(file);
    } catch {
      setError("Could not open config.json. Check that your system has an app for JSON files.");
    }
  };
  return (
    <button type="button" class="button-quiet" disabled={!file} title={file} onClick={() => void open()}>
      Open file
    </button>
  );
}

function HookItem({ h }: { h: HookView }): JSX.Element {
  const scope = hookScope(h);
  const where = h.source === "project" ? (h.active ? "project" : "project, not trusted") : "";
  const meta = [scope, where].filter(Boolean).join(", ");
  return (
    <li class={h.active ? undefined : "is-off"}>
      <span class="hook-event">{h.event}</span>
      <span class="set-path" title={h.run}>{h.run}</span>
      {meta ? <span class="hook-meta">{meta}</span> : null}
    </li>
  );
}

/** Below the row, over its full width: every hook, then what was left out of the files. */
export function HooksList(): JSX.Element | null {
  const cwd = openFolder();
  useEffect(() => { void loadHooks(cwd); }, [cwd]);
  const list = hooks.value;
  if (hooksError.value) return <p class="set-list-none" role="status">{hooksError.value}</p>;
  if (!list) return null;
  return (
    <>
      {list.hooks.length ? (
        <ul class="set-list" aria-label="Hooks">
          {list.hooks.map((h, i) => <HookItem key={`${h.source}-${h.event}-${i}`} h={h} />)}
        </ul>
      ) : (
        <p class="set-list-none">No hooks yet. Add them under "hooks" in config.json, or in .localcode/settings.json of a trusted project.</p>
      )}
      {list.problems.length ? (
        <p class="set-list-none" role="status">Left out: {list.problems.join("; ")}</p>
      ) : null}
    </>
  );
}
