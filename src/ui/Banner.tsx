import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
  agentLog, agentStatus, booted, chats, dismissVersionNotice, globalError, markVersionNoticeShown, page, restartAgent,
  serverDown, settings, versionNotice,
} from "../state/app";
import { appUpdate, later, noteLines, progressText, restartNow, startUpdate, updateStaged, type AppUpdate } from "../state/update";
import { Icon } from "./Icon";
import { introPlaying } from "./Intro";
import { Collapse } from "./motion";

type BannerId = "agent" | "server" | "error" | "update" | "version";

// Each page draws the banners under its part of the top row, so opening another page draws them
// again. Only a banner that was not up already is news.
const up = new Set<BannerId>();

/** What is wrong (or new) for the whole window, in a strip under the top row. */
export function Banners(): JSX.Element | null {
  const status = agentStatus.value;
  const down = !status.running && status.error !== null;
  const update = appUpdate.value;
  // While the agent is down every refused action says so too; the agent banner already does.
  const error = down ? null : globalError.value;
  const version = versionNotice.value;
  const shown: Record<BannerId, boolean> = {
    agent: down, server: !down && serverDown.value, error: Boolean(error), update: Boolean(update), version: Boolean(version),
  };
  // After the render that took a banner away, it counts as gone, so its return is news again.
  const gone = (Object.keys(shown) as BannerId[]).filter((id) => !shown[id]).join(" ");
  useEffect(() => { for (const id of gone.split(" ")) up.delete(id as BannerId); }, [gone]);
  if (!Object.values(shown).some(Boolean)) return null;
  return (
    <div class="banners">
      {down ? <AgentDown error={status.error!} log={agentLog.value} /> : null}
      {shown.server ? <ServerDown /> : null}
      {error ? (
        <Banner id="error" tone="error" onDismiss={() => (globalError.value = null)}>
          <span class="banner-text">{error}</span>
        </Banner>
      ) : null}
      {update ? <UpdateBanner update={update} /> : null}
      {/* The agent is not the version this app was built for: worth knowing, not an error. */}
      {version ? <VersionNotice text={version} /> : null}
    </div>
  );
}

function Banner({ id, tone, onDismiss, children, below }: {
  id: BannerId; tone: "error" | "warn" | "info"; onDismiss?: () => void; children: ComponentChildren; below?: ComponentChildren;
}): JSX.Element {
  // A banner that was not up yet is announced, at startup too; a banner drawn again by another page
  // is not read out again. Only what appears later (news) animates in; banners there at startup or
  // under the intro do not.
  const [{ fresh, news }] = useState(() => {
    const fresh = !up.has(id);
    up.add(id);
    return { fresh, news: fresh && booted.value && !introPlaying() };
  });
  return (
    <div class={`banner banner-${tone} banner-${id}${news ? "" : " is-static"}`} role={fresh ? (tone === "info" ? "status" : "alert") : undefined}>
      <div class="banner-row">
        <span class="banner-knot" aria-hidden="true" />
        {children}
        {onDismiss ? (
          <button type="button" class="icon-button banner-close" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
            <Icon name="x" size={14} />
          </button>
        ) : null}
      </div>
      {below}
    </div>
  );
}

/** The version notice; once it is on screen it has been seen, so it does not come back for this pair. */
function VersionNotice({ text }: { text: string }): JSX.Element {
  useEffect(() => { markVersionNoticeShown(); }, [text]);
  return (
    <Banner id="version" tone="info" onDismiss={dismissVersionNotice}>
      <span class="banner-text">{text}</span>
    </Banner>
  );
}

/** The app's own update, from offer to restart (src/state/update.ts). */
function UpdateBanner({ update }: { update: AppUpdate }): JSX.Element {
  const [open, setOpen] = useState(false);
  const notes = noteLines(update.notes);
  const { phase } = update;
  const v = `v${update.version}`;
  const button = (label: string, onClick: () => void) => <button type="button" class="text-button" onClick={onClick}>{label}</button>;
  let text: ComponentChildren;
  let actions: ComponentChildren = null;
  switch (phase.kind) {
    case "available":
      text = <>LocalCode <span class="sweep">{v}</span> is available.</>;
      actions = <>{button("Update", () => void startUpdate())}{button("Later", later)}</>;
      break;
    case "downloading": {
      const done = progressText(phase.downloaded, phase.total);
      text = `Downloading LocalCode ${v}${done ? ` (${done})` : ""}`;
      break;
    }
    case "installing":
      text = `Installing LocalCode ${v}`;
      break;
    case "ready":
      text = phase.installed ? `LocalCode ${v} is installed. Restart to use it.` : `LocalCode ${v} is ready. Restart to install it.`;
      actions = <>{button("Restart now", () => void restartNow())}{button("Later", later)}</>;
      break;
    case "restarting":
      text = "Restarting LocalCode";
      break;
    case "failed":
      text = phase.message;
      actions = <>{button("Try again", () => void startUpdate())}{button("Later", later)}</>;
      break;
  }
  const share = phase.kind === "downloading" && phase.total ? Math.min(1, phase.downloaded / phase.total) : null;
  const below = (
    <>
      {phase.kind === "downloading" ? (
        <div
          class="banner-progress" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={share === null ? undefined : Math.floor(share * 100)}
        >
          <span class="banner-progress-fill" style={{ transform: `scaleX(${share ?? 0})` }} />
        </div>
      ) : null}
      {notes.length ? (
        <Collapse open={open} id="update-notes">
          <ul class="banner-notes" aria-label={`What's new in ${v}`}>
            {notes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        </Collapse>
      ) : null}
    </>
  );
  return (
    <Banner id="update" tone={phase.kind === "failed" ? "error" : "info"} below={below}>
      <span class="banner-text">{text}</span>
      {notes.length && phase.kind !== "restarting" ? (
        <button
          type="button" class={`text-button banner-toggle${open ? " is-open" : ""}`} aria-expanded={open} aria-controls="update-notes"
          onClick={() => setOpen(!open)}
        >
          <Icon name="chevron-right" size={14} />What's new
        </button>
      ) : null}
      {actions}
    </Banner>
  );
}

/** The reason as a sentence; `npm i -g localcode-agent` in backticks shows in the code font. */
function Reason({ text }: { text: string }): JSX.Element {
  const sentence = /[.!?]$/.test(text) ? text : `${text}.`;
  return <>{sentence.split("`").map((part, i) => (i % 2 ? <code key={i} class="banner-code">{part}</code> : part))}</>;
}

function AgentDown({ error, log }: { error: string; log: string[] }): JSX.Element {
  const [busy, setBusy] = useState(false);
  // The update replaced the agent's files: only the app's restart starts it again, as the new version.
  if (updateStaged.value) {
    return (
      <Banner id="agent" tone="error">
        <span class="banner-text">LocalCode was updated. Restart it to finish the update.</span>
        <button type="button" class="button-quiet" onClick={() => void restartNow()}>Restart now</button>
      </Banner>
    );
  }
  const restart = () => {
    setBusy(true);
    void restartAgent().finally(() => setBusy(false));
  };
  return (
    <Banner id="agent" tone="error" below={log.length ? <pre class="banner-log">{log.join("\n")}</pre> : null}>
      <span class="banner-text">
        <Reason text={error} />
        {chats.value.length ? " Your chats are kept." : ""} Restart it to go on.
      </span>
      <button type="button" class="button-quiet" disabled={busy} onClick={restart}>{busy ? "Restarting" : "Restart"}</button>
    </Banner>
  );
}

function ServerDown(): JSX.Element {
  const list = settings.value?.settings ?? [];
  const url = list.find((s) => s.id === "url")?.value;
  const provider = list.find((s) => s.id === "provider")?.value;
  return (
    <Banner id="server" tone="warn" onDismiss={() => (serverDown.value = false)}>
      <span class="banner-text">
        {url ? `The model server at ${url} is not reachable.` : "The model server is not reachable."}
        {provider ? ` Start ${provider} or change the server in Settings.` : " Start it or change the server in Settings."}
      </span>
      <button type="button" class="text-button" onClick={() => (page.value = "settings")}>Open settings</button>
    </Banner>
  );
}
