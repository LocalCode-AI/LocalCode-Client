import { computed, signal } from "@preact/signals";
import { agentClient, booted, settings } from "./app";
import { draftOf, keepDraft, showNote } from "./ui";

/**
 * Dictation: the mic button records, Stop sends the audio to the agent (`_localcode/voice/transcribe`),
 * which passes it to the user's own Whisper server, and the text goes into the composer, not sent.
 * The microphone is asked for only on the first use. Nothing is kept: the audio lives in memory
 * until it is sent and is never written anywhere.
 *
 * A recording ends when the window loses the focus or hides (what was said is transcribed) and when
 * the page goes away (the microphone is let go, the audio dropped). A transcription still running
 * when the page reloads is not lost: its id is in sessionStorage, and the new page asks the agent
 * for its text (`_localcode/voice/result`).
 */

export type VoicePhase = "idle" | "starting" | "recording" | "transcribing";

export interface VoiceState {
  phase: VoicePhase;
  /** The chat whose composer gets the text. */
  chatId: string | null;
  /** When the recording began (Date.now()). */
  startedAt: number;
}

const IDLE: VoiceState = { phase: "idle", chatId: null, startedAt: 0 };

export const voice = signal<VoiceState>(IDLE);

/** Whether you set a transcription server of your own (Settings, Integrations, Voice). */
export const voiceOwnServer = computed(() => {
  const s = settings.value?.settings.find((x) => x.id === "voice.url");
  return typeof s?.raw === "string" && s.raw.trim() !== "";
});

/**
 * Whether the installed app brings its own speech recognition (whisper.cpp and a model, started on
 * the first dictation by src-tauri/src/voice.rs). Asked once at start; false in a plain browser.
 */
export const voiceBuiltin = signal(false);
void (async () => {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    voiceBuiltin.value = await invoke<boolean>("voice_builtin_available");
  } catch { /* an older shell: only your own server */ }
})();

/** Whether dictation works: your own server, or the app's. Without either the mic button says how to set one up. */
export const voiceReady = computed(() => voiceOwnServer.value || voiceBuiltin.value);

/** The app's own speech server, started now if needed; undefined when yours is set or the app has none. */
async function builtinAddress(): Promise<string | undefined> {
  if (voiceOwnServer.peek() || !voiceBuiltin.peek()) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke<string | null>("voice_builtin")) ?? undefined;
}

/** The longest recording; it is stopped and transcribed then. */
export const MAX_RECORD_MS = 5 * 60_000;
/** Shorter than this is no speech, only a click. */
const MIN_RECORD_MS = 300;
/** The sample rate Whisper works in; the recording is brought down to it. */
export const WHISPER_RATE = 16_000;
/** Where a running transcription's id waits out a reload. */
const PENDING = "localcode.voice.pending";

export const SETUP_NOTE = "Dictation needs your Whisper server. Set it in Settings, Integrations, Voice.";

/** The open microphone, as the recorder gives it. */
export interface Mic {
  /** The loudness of the last moment, 0 to 1. */
  level(): number;
  /** Ends the recording and returns it as a 16 kHz mono WAV. */
  stop(): Promise<Uint8Array>;
  /** Ends the recording and drops it. */
  abort(): void;
}

export type MicFailure = "unsupported" | "denied" | "none" | "busy" | "failed";

export class MicError extends Error {
  constructor(readonly reason: MicFailure) {
    super(reason);
    this.name = "MicError";
  }
}

/** What the user reads when the microphone cannot be used. */
export function micMessage(reason: MicFailure): string {
  switch (reason) {
    case "denied": return "Microphone access was denied. Allow it for LocalCode in your system's privacy settings, then try again.";
    case "none": return "No microphone was found.";
    case "busy": return "The microphone is in use by another app.";
    case "unsupported": return "This window cannot record audio.";
    default: return "Could not start the microphone.";
  }
}

let openMic: () => Promise<Mic> = browserMic;

/** Tests record from a fake microphone. */
export function setMicForTests(open: (() => Promise<Mic>) | null): void {
  openMic = open ?? browserMic;
}

let mic: Mic | null = null;
/** The page is going (a reload): what it was waiting for is the next page's, so nothing is forgotten. */
let leaving = false;
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { leaving = true; });
let limit: ReturnType<typeof setTimeout> | undefined;
/** The transcription the composer waits for; another id (or none) means it was let go. */
let current: string | null = null;
let seq = 0;

// ── where the text goes ─────────────────────────────────────────────────────

const targets = new Map<string, (text: string) => void>();

/** A composer takes the text for `chatId` at its caret; returns the cleanup. */
export function voiceTarget(chatId: string, insert: (text: string) => void): () => void {
  targets.set(chatId, insert);
  return () => { if (targets.get(chatId) === insert) targets.delete(chatId); };
}

/** `text` joined to `draft` with one space between, unless one is there already. */
export function joinText(draft: string, text: string): string {
  if (!draft) return text;
  return /\s$/.test(draft) ? draft + text : `${draft} ${text}`;
}

/** The text goes to the chat's composer, or onto its draft when no composer shows it now. */
function deliver(chatId: string, text: string): void {
  const words = text.trim();
  if (!words) { showNote("Nothing was heard"); return; }
  const insert = targets.get(chatId);
  if (insert) { insert(words); return; }
  const draft = draftOf(chatId);
  keepDraft(chatId, joinText(draft.text, words), draft.files);
}

// ── the recording ───────────────────────────────────────────────────────────

/** The open recording's loudness, 0 to 1 (0 when none). */
export function micLevel(): number {
  return mic?.level() ?? 0;
}

/** Starts recording for `chatId`; the microphone is asked for now, on first use. */
export async function startDictation(chatId: string): Promise<void> {
  if (voice.value.phase !== "idle") return;
  if (!voiceReady.value) { showNote(SETUP_NOTE, 6000); return; }
  if (!agentClient()) { showNote("The agent is not running."); return; }
  voice.value = { phase: "starting", chatId, startedAt: 0 };
  let opened: Mic;
  try {
    opened = await openMic();
  } catch (e) {
    if (voice.value.phase === "starting") voice.value = IDLE;
    showNote(micMessage(e instanceof MicError ? e.reason : "failed"), 7000);
    return;
  }
  // Cancelled (Esc, the page going) while the microphone was being asked for.
  if (voice.value.phase !== "starting" || voice.value.chatId !== chatId) { opened.abort(); return; }
  mic = opened;
  voice.value = { phase: "recording", chatId, startedAt: Date.now() };
  limit = setTimeout(() => void stopDictation(), MAX_RECORD_MS);
  listen(true);
}

/** Ends the recording and transcribes it into the composer. */
export async function stopDictation(): Promise<void> {
  const v = voice.value;
  if (v.phase === "starting") { voice.value = IDLE; return; }
  if (v.phase !== "recording" || !mic || !v.chatId) return;
  const m = mic;
  const chatId = v.chatId;
  const short = Date.now() - v.startedAt < MIN_RECORD_MS;
  endRecording();
  if (short) { m.abort(); voice.value = IDLE; return; }
  voice.value = { ...v, phase: "transcribing" };
  let wav: Uint8Array;
  try {
    wav = await m.stop();
  } catch {
    voice.value = IDLE;
    showNote("Could not read the recording.");
    return;
  }
  await transcribe(chatId, wav);
}

/** Esc: drops the recording, or lets the transcription go. False when nothing was going on. */
export function cancelDictation(): boolean {
  const v = voice.value;
  if (v.phase === "idle") return false;
  if (v.phase === "recording") { const m = mic; endRecording(); m?.abort(); }
  if (v.phase === "transcribing" && current) {
    const id = current;
    current = null;
    forget();
    void agentClient()?.request("_localcode/voice/cancel", { id }).catch(() => {});
  }
  voice.value = IDLE;
  return true;
}

/** Records, or stops the recording, in `chatId`: the button and the shortcut. */
export function toggleDictation(chatId: string): void {
  const v = voice.value;
  if (v.phase === "recording" && v.chatId === chatId) void stopDictation();
  else if (v.phase === "idle") void startDictation(chatId);
  else if (v.phase === "transcribing" && v.chatId === chatId) cancelDictation();
}

function endRecording(): void {
  mic = null;
  clearTimeout(limit);
  listen(false);
}

// The window loses the focus or hides: the recording ends, and what was said is transcribed.
const onLeave = () => void stopDictation();
const onHidden = () => { if (document.visibilityState === "hidden") void stopDictation(); };
// The page goes (a reload, the window closing): the microphone is let go at once.
const onGone = () => {
  if (voice.value.phase !== "recording" && voice.value.phase !== "starting") return;
  const m = mic;
  endRecording();
  m?.abort();
  voice.value = IDLE;
};

function listen(on: boolean): void {
  const way = on ? "addEventListener" : "removeEventListener";
  window[way]("blur", onLeave);
  window[way]("pagehide", onGone);
  document[way]("visibilitychange", onHidden);
}

// ── the transcription ───────────────────────────────────────────────────────

interface Pending { id: string; chatId: string }

function remember(p: Pending): void {
  try { sessionStorage.setItem(PENDING, JSON.stringify(p)); } catch { /* a reload loses it */ }
}

function forget(): void {
  try { sessionStorage.removeItem(PENDING); } catch { /* nothing kept */ }
}

function pending(): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) ?? "null");
    if (p && typeof p.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(p.id) && typeof p.chatId === "string") return { id: p.id, chatId: p.chatId };
  } catch { /* none */ }
  return null;
}

const failure = (e: unknown) => {
  const msg = (e as { message?: unknown })?.message;
  return typeof msg === "string" && msg ? msg : "Could not transcribe the recording.";
};

async function transcribe(chatId: string, wav: Uint8Array): Promise<void> {
  const c = agentClient();
  if (!c) { voice.value = IDLE; showNote("The agent is not running."); return; }
  const id = `dictation-${Date.now().toString(36)}-${(++seq).toString(36)}`;
  current = id;
  remember({ id, chatId });
  let local: string | undefined;
  try {
    local = await builtinAddress();
  } catch (e) {
    voice.value = IDLE;
    forget();
    showNote(typeof e === "string" && e ? e : "Speech recognition did not start.");
    return;
  }
  await settle(id, chatId, c.request<{ text: string }>("_localcode/voice/transcribe", { id, audio: toBase64(wav), mime: "audio/wav", ...(local ? { local } : {}) }));
}

/**
 * The answer for `id`: its text goes to the chat, unless it was let go meanwhile. Only a definite
 * answer from the agent (the text, or its reason in `data.code`) ends the saved id: a request that
 * fails without one lost the line, as under a reload (the connection drops before the page is
 * gone), and the next page asks the agent for the text.
 */
async function settle(id: string, chatId: string, answer: Promise<{ text: string }>): Promise<void> {
  let keep = false;
  try {
    const r = await answer;
    if (current !== id || leaving) return;
    deliver(chatId, typeof r?.text === "string" ? r.text : "");
  } catch (e) {
    if (current !== id) return;
    const code = (e as { data?: { code?: unknown } })?.data?.code;
    keep = typeof code !== "string";
    // Gone: the agent restarted, or it was long ago. Nothing to say.
    if (!leaving && code !== "gone" && code !== "cancelled") showNote(failure(e), 7000);
  } finally {
    if (current === id && !leaving) {
      current = null;
      if (!keep) forget();
      voice.value = IDLE;
    }
  }
}

/** After a reload: the transcription that ran when the page went, if the agent still has it. */
export async function resumeDictation(): Promise<void> {
  const p = pending();
  const c = agentClient();
  if (!p || !c || voice.value.phase !== "idle") return;
  current = p.id;
  voice.value = { phase: "transcribing", chatId: p.chatId, startedAt: 0 };
  await settle(p.id, p.chatId, c.request<{ text: string }>("_localcode/voice/result", { id: p.id }));
}

// The page came up (perhaps after a reload): a transcription it left running comes back.
booted.subscribe((up) => { if (up) void resumeDictation(); });

// ── audio ───────────────────────────────────────────────────────────────────

/** Bytes as base64, in pieces so a long recording does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Loudness of a block of samples, 0 (below -50 dB) to 1 (-10 dB and up). */
export function levelOf(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  if (rms <= 0) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 50) / 40));
}

/** Samples brought from `from` Hz down to `to` Hz, each the average of the ones it stands for. */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (to >= from) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += input[j];
    out[i] = b > a ? sum / (b - a) : 0;
  }
  return out;
}

/** Samples (-1 to 1) as a 16-bit mono WAV file. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const micFailure = (e: unknown): MicFailure => {
  const name = (e as { name?: unknown })?.name;
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "none";
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return "busy";
  return "failed";
};

/** The window's microphone through Web Audio: raw samples, no codec, so every server takes them. */
async function browserMic(): Promise<Mic> {
  const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  const Ctx = typeof window !== "undefined"
    ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
    : undefined;
  if (!media?.getUserMedia || !Ctx) throw new MicError("unsupported");
  let stream: MediaStream;
  try {
    stream = await media.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    throw new MicError(micFailure(e));
  }
  let ctx: AudioContext;
  try {
    ctx = new Ctx();
  } catch {
    for (const t of stream.getTracks()) t.stop();
    throw new MicError("failed");
  }
  const rate = ctx.sampleRate;
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessor rather than a worklet: a worklet is a module the page's rules would have to allow.
  const tap = ctx.createScriptProcessor(4096, 1, 1);
  const silent = ctx.createGain();
  silent.gain.value = 0;
  const chunks: Float32Array[] = [];
  let level = 0;
  tap.onaudioprocess = (e) => {
    const block = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(block));
    level = levelOf(block);
  };
  source.connect(tap);
  tap.connect(silent);
  silent.connect(ctx.destination);
  await ctx.resume().catch(() => {});
  let open = true;
  const release = () => {
    if (!open) return;
    open = false;
    tap.onaudioprocess = null;
    try { source.disconnect(); tap.disconnect(); silent.disconnect(); } catch { /* already apart */ }
    for (const t of stream.getTracks()) t.stop();
    void ctx.close().catch(() => {});
  };
  return {
    level: () => (open ? level : 0),
    stop: async () => {
      release();
      return encodeWav(downsample(concat(chunks), rate, WHISPER_RATE), WHISPER_RATE);
    },
    abort: () => { release(); chunks.length = 0; },
  };
}
