import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { shortcutLabel } from "../quick/protocol";
import { DEFAULT_SHORTCUT, loadQuickPrefs, openQuickEntry, quickPrefs, saveQuickPrefs, shortcutFromKey } from "../state/quickPrefs";

/** What the settings search finds quick entry by. */
export const QUICK_WORDS = /quick|shortcut|hotkey|global|tray|spotlight|schnell|tastenk|kürzel|kuerzel/i;

/**
 * Settings > Desktop > Quick entry: the system-wide shortcut that opens the small LocalCode window
 * from any app, whether it is on, and whether the window closes when you click elsewhere. Kept by
 * the shell (src-tauri/src/quick.rs), not by the agent.
 */
export function QuickEntrySettings(): JSX.Element | null {
  const q = quickPrefs.value;
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  useEffect(() => { void loadQuickPrefs(); }, []);
  if (!q) return null;
  const label = shortcutLabel(q.shortcut);

  const save = (change: Parameters<typeof saveQuickPrefs>[0]) => void saveQuickPrefs(change).then(setError);

  // Keys pressed while recording are read here and go nowhere else (not to the dialog's Escape).
  const onKeyDown = (e: KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) { setRecording(false); return; }
    const next = shortcutFromKey(e);
    if (!next) return;
    setRecording(false);
    save({ shortcut: next });
  };

  const problem = error ?? (q.enabled && !q.active && !q.offByEnv ? q.error : null);
  return (
    <section class="set-sub" aria-label="Quick entry">
      <h4 class="set-sub-name">Quick entry</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="quickEntry">
          <div class="set-text">
            <span class="set-label" id="set-quick">Quick entry</span>
            <span class="set-hint">
              {`${label} opens a small LocalCode window over any app: ask, read the answer, and open it in LocalCode if you want more. Also in the tray.`}
            </span>
            {q.offByEnv ? <span class="set-hint">LOCALCODE_NO_GLOBAL_SHORTCUT turns the shortcut off right now.</span> : null}
            {problem ? <span class="set-error" role="alert">{problem}</span> : null}
          </div>
          <div class="set-control">
            <button
              type="button" role="switch" aria-checked={q.enabled} aria-labelledby="set-quick"
              class={`switch${q.enabled ? " is-on" : ""}`} onClick={() => save({ enabled: !q.enabled })}
            >
              <span class="switch-knob" />
            </button>
          </div>
        </div>
        <div class="set-row" data-setting="quickShortcut">
          <div class="set-text">
            <span class="set-label" id="set-quick-shortcut">Shortcut</span>
            <span class="set-hint">
              {recording ? "Press the keys you want, with Ctrl, Alt or Win/Cmd. Esc keeps the one you have." : "Works in every app while LocalCode runs."}
            </span>
          </div>
          <div class="set-control">
            {q.shortcut !== DEFAULT_SHORTCUT && !recording ? (
              <button type="button" class="text-button" onClick={() => save({ shortcut: DEFAULT_SHORTCUT })}>Reset</button>
            ) : null}
            <button
              type="button" class={`button-quiet quick-record${recording ? " is-recording" : ""}`} aria-labelledby="set-quick-shortcut"
              aria-pressed={recording} onClick={() => { setError(null); setRecording(!recording); }} onKeyDown={onKeyDown}
              onBlur={() => setRecording(false)}
            >
              {recording ? "Press keys" : <kbd>{label}</kbd>}
            </button>
          </div>
        </div>
        <div class="set-row" data-setting="quickCloseOnBlur">
          <div class="set-text">
            <span class="set-label" id="set-quick-blur">Close when you click elsewhere</span>
            <span class="set-hint">Off, it stays until you press Esc.</span>
          </div>
          <div class="set-control">
            <button
              type="button" role="switch" aria-checked={q.closeOnBlur} aria-labelledby="set-quick-blur"
              class={`switch${q.closeOnBlur ? " is-on" : ""}`} onClick={() => save({ closeOnBlur: !q.closeOnBlur })}
            >
              <span class="switch-knob" />
            </button>
          </div>
        </div>
        <div class="set-row">
          <div class="set-text">
            <span class="set-label">Try it</span>
            <span class="set-hint">Opens the quick entry window now.</span>
          </div>
          <div class="set-control">
            <button type="button" class="button-quiet" onClick={openQuickEntry}>Open quick entry</button>
          </div>
        </div>
      </div>
    </section>
  );
}
