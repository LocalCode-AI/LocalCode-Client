import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { keepInTray, loadTray, setKeepInTray } from "../state/tray";

/** What the settings search finds the tray by. */
export const TRAY_WORDS = /tray|background|close|quit|hintergrund|schlie|beenden|taskleiste|menu bar/i;

// Not from keys.ts: that pulls in the whole window's shortcuts and their state.
const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const QUIT_KEY = isMac ? "Cmd+Q" : "Ctrl+Q";

/** Settings > Desktop > Tray: whether closing the window hides it or quits. Kept by the shell (src-tauri/src/tray.rs). */
export function TraySettings(): JSX.Element | null {
  const on = keepInTray.value;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void loadTray(); }, []);
  if (on === null) return null;
  const where = isMac ? "menu bar" : "tray";
  return (
    <section class="set-sub" aria-label="Tray">
      <h4 class="set-sub-name">{isMac ? "Menu bar" : "Tray"}</h4>
      <div class="set-rows">
        <div class="set-row" data-setting="keepInTray">
          <div class="set-text">
            <span class="set-label" id="set-tray">{`Keep running in the ${where} when closed`}</span>
            <span class="set-hint">
              {on
                ? `Closing the window hides it; chats, background commands and automations keep working. Quit from the ${where} or with ${QUIT_KEY}.`
                : "Closing the window quits LocalCode."}
            </span>
            {error ? <span class="set-error" role="alert">{error}</span> : null}
          </div>
          <div class="set-control">
            <button
              type="button" role="switch" aria-checked={on} aria-labelledby="set-tray"
              class={`switch${on ? " is-on" : ""}`} onClick={() => void setKeepInTray(!on).then(setError)}
            >
              <span class="switch-knob" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
