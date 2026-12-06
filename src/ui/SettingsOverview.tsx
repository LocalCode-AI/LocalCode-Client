import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { SettingView } from "../acp/types";
import { models, setSetting, settings } from "../state/app";
import { setTheme, theme, THEME_LABEL, THEMES, activeCustom, type Theme } from "../state/theme";
import { voiceBuiltin, voiceOwnServer } from "../state/voice";
import { notificationsOn, setNotifications } from "../state/notify";
import { ConnectionTest } from "./ConnectionTest";
import { Icon, type IconName } from "./Icon";
import { Segments } from "./Segments";
import { APPEARANCE, DESKTOP, MODEL, PERMISSIONS, VOICE } from "./settingsSections";

// Settings, Overview: the settings changed most, each on a card you can use right there (the
// theme, the answer style, the connection test), with a way to its whole section.

const STYLE_LABEL: Record<string, string> = { default: "Default", concise: "Concise", explanatory: "Explanatory", learning: "Learning" };
const STYLE_HINT: Record<string, string> = {
  default: "Answers as it sees fit",
  concise: "Short and to the point",
  explanatory: "Says why as it works",
  learning: "Leaves small pieces for you to write",
};

const find = (id: string): SettingView | undefined => settings.value?.settings.find((s) => s.id === id);

/** A section's state in a few words, for the list of sections and the cards. */
export function sectionSummary(title: string): string {
  switch (title) {
    case MODEL: return models.value?.current || "No model picked";
    case APPEARANCE: return activeCustom.value ? activeCustom.value.name : THEME_LABEL[theme.value as Theme] ?? "";
    case VOICE: return voiceOwnServer.value ? "Your server" : voiceBuiltin.value ? "Ready, on this computer" : "Not set up";
    case PERMISSIONS: {
      const r = find("permissions")?.rules;
      if (!r) return "";
      const n = r.allow.length + r.ask.length + r.deny.length;
      return n ? `${n} rule${n === 1 ? "" : "s"}` : "Everything asks";
    }
    case DESKTOP: return notificationsOn.value ? "Notifications on" : "Notifications off";
    default: return "";
  }
}

function Card({ icon, title, value, children, go, goLabel }: {
  icon: IconName; title: string; value: string; children?: JSX.Element | null; go: () => void; goLabel: string;
}): JSX.Element {
  return (
    <section class="ov-card" aria-label={title}>
      <header class="ov-head">
        <span class="ov-icon" aria-hidden="true"><Icon name={icon} size={15} /></span>
        <span class="ov-title">{title}</span>
        <span class="ov-value" title={value}>{value}</span>
      </header>
      {children ? <div class="ov-body">{children}</div> : null}
      <button type="button" class="text-button ov-go" onClick={go}>{goLabel}<Icon name="forward" size={12} /></button>
    </section>
  );
}

export function SettingsOverview({ go }: { go: (section: string) => void }): JSX.Element {
  const style = find("style");
  const provider = find("provider")?.value ?? "";
  const url = find("url")?.value ?? "";
  const [styleError, setStyleError] = useState<string | null>(null);
  return (
    <div class="ov-grid">
      <Card icon="server" title="Model" value={sectionSummary(MODEL)} go={() => go(MODEL)} goLabel="Server, model and answers">
        <>
          <p class="ov-line">{provider}{url ? ` at ${url}` : ""}</p>
          <ConnectionTest />
        </>
      </Card>
      <Card icon="window" title="Look" value={sectionSummary(APPEARANCE)} go={() => go(APPEARANCE)} goLabel="Themes, snow and the window">
        <Segments choices={THEMES} cur={THEMES.includes(theme.value as Theme) ? theme.value : ""} labelId="ov-theme" pick={(c) => setTheme(c as Theme)} labelOf={(c) => THEME_LABEL[c as Theme]} />
      </Card>
      {style?.choices ? (
        <Card icon="thread" title="Answer style" value={STYLE_HINT[String(style.raw ?? "default")] ?? ""} go={() => go(MODEL)} goLabel="Temperature and length">
          <>
            <Segments choices={style.choices} cur={String(style.raw ?? "default")} labelId="ov-style"
              pick={async (c) => setStyleError(await setSetting("style", c))} labelOf={(c) => STYLE_LABEL[c] ?? c} />
            {styleError ? <p class="set-error" role="alert">{styleError}</p> : null}
          </>
        </Card>
      ) : null}
      <Card icon="mic" title="Voice" value={sectionSummary(VOICE)} go={() => go(VOICE)} goLabel="Your own server and language">
        <p class="ov-line">
          {voiceOwnServer.value ? "Dictation goes to the server you set." : voiceBuiltin.value ? "Press the mic in the message box, or Ctrl+Shift+D. Nothing leaves this computer." : "Set a Whisper server to dictate."}
        </p>
      </Card>
      <Card icon="check" title="Permissions" value={sectionSummary(PERMISSIONS)} go={() => go(PERMISSIONS)} goLabel="Rules and trusted folders">
        <p class="ov-line">What runs without asking you. Each chat can also accept edits on its own, under the message box.</p>
      </Card>
      <Card icon="monitor" title="Notifications" value={notificationsOn.value ? "On" : "Off"} go={() => go(DESKTOP)} goLabel="Tray, quick entry and updates">
        <Segments choices={["on", "off"]} cur={notificationsOn.value ? "on" : "off"} labelId="ov-notify"
          pick={(c) => void setNotifications(c === "on")} labelOf={(c) => (c === "on" ? "On" : "Off")} />
      </Card>
    </div>
  );
}
