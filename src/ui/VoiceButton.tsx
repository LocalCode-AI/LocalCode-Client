import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { page } from "../state/app";
import { focusSetting } from "../state/ui";
import { MAX_RECORD_MS, micLevel, toggleDictation, voice, voiceReady } from "../state/voice";
import { keyLabel } from "../keys";
import { Icon } from "./Icon";
import { motionOff, Swap, useLeaving } from "./motion";

/** The bars of the level meter, each a share of the loudness: highest in the middle. */
const BARS = [0.55, 0.8, 1, 0.8, 0.55];
/** A silent bar is a short stroke, not gone. */
const FLOOR = 0.16;
/** The time turns brass for the last half minute before the recording stops on its own. */
const NEAR_END_MS = MAX_RECORD_MS - 30_000;

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * The mic button beside the paperclip, and while it works what it does: a calm level meter and the
 * time while recording, a breathing knot while the server transcribes. Without a transcription
 * server it stays dim and leads to the setting.
 */
export function VoiceButton({ chatId }: { chatId: string }): JSX.Element {
  const v = voice.value;
  const ready = voiceReady.value;
  const mine = v.chatId === chatId && v.phase !== "idle";
  const elsewhere = v.phase !== "idle" && !mine;
  const recording = mine && v.phase === "recording";
  const transcribing = mine && v.phase === "transcribing";
  const live = useLeaving(mine ? v.phase : null);
  const key = keyLabel("D", true);

  const label = !ready ? "Dictate (not set up)" : recording ? "Stop and transcribe" : transcribing ? "Stop transcribing" : "Dictate";
  const title = !ready
    ? "Dictation needs your Whisper server: set it in Settings"
    : elsewhere ? "Dictating in another chat"
    : recording ? `Stop and transcribe (${key}), Esc drops it`
    : transcribing ? "Transcribing, click to stop"
    : `Dictate (${key})`;

  const click = () => {
    if (!ready) { page.value = "settings"; focusSetting.value = "voice.url"; return; }
    toggleDictation(chatId);
  };

  return (
    <span class="voice">
      <button
        type="button"
        class={`icon-button voice-button${recording ? " is-recording" : ""}${!ready ? " is-off" : ""}`}
        aria-label={label} title={title} aria-pressed={recording}
        aria-disabled={!ready || elsewhere || undefined} disabled={elsewhere || (mine && v.phase === "starting")}
        onClick={click}
      >
        <Swap onIs={recording} off={<Icon name="mic" />} on={<Icon name="stop" />} />
      </button>
      {live.shown ? (
        <span class={`voice-live${live.leaving ? " is-leaving" : ""}`} onAnimationEnd={live.onAnimationEnd} aria-live="polite">
          {live.shown === "transcribing" ? (
            <>
              <span class="voice-knot" aria-hidden="true" />
              <span class="voice-label micro">Transcribing</span>
            </>
          ) : live.shown === "recording" ? (
            <Recording startedAt={v.startedAt} />
          ) : (
            <span class="sr-only">Starting the microphone</span>
          )}
        </span>
      ) : null}
    </span>
  );
}

/** The meter and the time: the bars follow the loudness softly (up quickly, down slowly). */
function Recording({ startedAt }: { startedAt: number }): JSX.Element {
  const bars = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let shown = 0;
    const paint = () => {
      const el = bars.current;
      if (!el) return;
      BARS.forEach((share, i) => {
        const bar = el.children[i] as HTMLElement | undefined;
        if (bar) bar.style.transform = `scaleY(${(FLOOR + (1 - FLOOR) * shown * share).toFixed(3)})`;
      });
    };
    // With motion off the meter still answers, a few times a second instead of every frame.
    if (motionOff()) {
      const t = setInterval(() => { shown = micLevel(); paint(); }, 200);
      return () => clearInterval(t);
    }
    let frame = 0;
    const tick = () => {
      const target = micLevel();
      shown += (target - shown) * (target > shown ? 0.35 : 0.1);
      paint();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const spent = Math.max(0, now - startedAt);
  return (
    <>
      <span class="sr-only">Recording</span>
      <span class="voice-meter" ref={bars} aria-hidden="true">
        {BARS.map((_, i) => <span key={i} class="voice-bar" />)}
      </span>
      <span class={`voice-time micro${spent >= NEAR_END_MS ? " is-near-end" : ""}`} role="timer" aria-label={`Recording for ${clock(spent)}`}>
        {clock(spent)}
      </span>
    </>
  );
}
