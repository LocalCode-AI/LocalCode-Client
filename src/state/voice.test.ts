// @vitest-environment jsdom
// Dictation (state/voice.ts): the microphone is asked for only when the button is used, the audio
// goes to the agent as a 16 kHz WAV, the text lands in the composer (never sent), and a recording
// ends cleanly when the window loses the focus, hides or the page goes. A fake microphone and a
// fake agent stand in; no real microphone is used.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const asked: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined || msg.id === undefined) return;
      asked.push({ method: msg.method, params: msg.params });
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e: any) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32603, message: e.message, data: e.data } }));
        }
      });
    },
    onLine: (cb: (l: string) => void) => { lineCb = cb; },
    onStderr: () => {},
    onExit: () => {},
    restart: async () => {},
    flush: async () => {},
  }),
  onAppClosing: () => {},
}));

const voiceSetting = (url: string) => ({ id: "voice.url", group: "Integrations", label: "transcription server", hint: "", kind: "text", value: url || "off", raw: url });
let serverUrl = "http://127.0.0.1:8080";
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c1", title: "One", cwd: "/repo", mode: "build", kind: "code", updatedAt: 1 }],
  "_localcode/settings/get": () => ({ groups: ["Integrations"], settings: [voiceSetting(serverUrl)] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
});

const app = await import("./app");
const ui = await import("./ui");
const voice = await import("./voice");

/** A fake microphone: counts how often it was opened, gives a fixed level and a tone as WAV. */
function fakeMic(opts: { fail?: string } = {}) {
  const m = { opened: 0, aborted: 0, stopped: 0 };
  voice.setMicForTests(async () => {
    m.opened++;
    if (opts.fail) throw new voice.MicError(opts.fail as any);
    return {
      level: () => 0.5,
      stop: async () => { m.stopped++; return voice.encodeWav(tone(), voice.WHISPER_RATE); },
      abort: () => { m.aborted++; },
    };
  });
  return m;
}

function tone(): Float32Array {
  const out = new Float32Array(voice.WHISPER_RATE / 2);
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * 440 * i) / voice.WHISPER_RATE) * 0.2;
  return out;
}

const transcribes = () => asked.filter((a) => a.method === "_localcode/voice/transcribe");
/** Lets the clock pass the shortest recording that counts. */
const speak = () => new Promise((r) => setTimeout(r, 350));

beforeAll(async () => {
  await app.start();
});

afterEach(() => {
  voice.cancelDictation();
  voice.setMicForTests(null);
  asked.length = 0;
  ui.statusNote.value = null;
  delete handlers["_localcode/voice/transcribe"];
  delete handlers["_localcode/voice/cancel"];
  sessionStorage.clear();
});

describe("audio", () => {
  it("brings 48 kHz down to 16 kHz by averaging", () => {
    const out = voice.downsample(new Float32Array([0.3, 0.3, 0.3, -0.6, 0, 0]), 48_000, 16_000);
    expect(Array.from(out).map((x) => Math.round(x * 10) / 10)).toEqual([0.3, -0.2]);
    const same = new Float32Array([1]);
    expect(voice.downsample(same, 16_000, 16_000)).toBe(same);
  });

  it("writes a 16-bit mono WAV, clamping what goes past full scale", () => {
    const wav = voice.encodeWav(new Float32Array([0, 1, -1, 2]), 16_000);
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(40, true)).toBe(8);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([0, 32767, -32768, 32767]);
  });

  it("measures loudness from silence to loud", () => {
    expect(voice.levelOf(new Float32Array(100))).toBe(0);
    expect(voice.levelOf(new Float32Array(100).fill(0.5))).toBe(1);
    const quiet = voice.levelOf(new Float32Array(100).fill(0.01));
    expect(quiet).toBeGreaterThan(0);
    expect(quiet).toBeLessThan(0.5);
  });

  it("turns long audio into base64 without overflowing the stack", () => {
    const bytes = new Uint8Array(300_000).map((_, i) => i % 256);
    expect(atob(voice.toBase64(bytes)).length).toBe(300_000);
    expect(voice.toBase64(new Uint8Array([104, 105]))).toBe("aGk=");
  });

  it("joins dictated text to a draft with one space", () => {
    expect(voice.joinText("", "hi")).toBe("hi");
    expect(voice.joinText("fix", "the parser")).toBe("fix the parser");
    expect(voice.joinText("fix ", "the parser")).toBe("fix the parser");
  });
});

describe("without a transcription server", () => {
  it("never asks for the microphone and says how to set it up", async () => {
    app.settings.value = { groups: [], settings: [voiceSetting("") as any] };
    const mic = fakeMic();
    expect(voice.voiceReady.value).toBe(false);
    await voice.startDictation("c1");
    expect(mic.opened).toBe(0);
    expect(voice.voice.value.phase).toBe("idle");
    expect(ui.statusNote.value).toBe(voice.SETUP_NOTE);
    app.settings.value = { groups: [], settings: [voiceSetting(serverUrl) as any] };
  });
});

describe("dictating", () => {
  it("asks for the microphone only when used, and puts the text into the composer, not sent", async () => {
    const mic = fakeMic();
    handlers["_localcode/voice/transcribe"] = () => ({ text: "fix the parser" });
    expect(mic.opened).toBe(0);
    const got: string[] = [];
    const off = voice.voiceTarget("c1", (t) => got.push(t));
    await voice.startDictation("c1");
    expect(mic.opened).toBe(1);
    expect(voice.voice.value).toMatchObject({ phase: "recording", chatId: "c1" });
    expect(voice.micLevel()).toBe(0.5);
    await speak();
    await voice.stopDictation();
    off();
    expect(got).toEqual(["fix the parser"]);
    expect(voice.voice.value.phase).toBe("idle");
    const [t] = transcribes();
    expect(t.params.mime).toBe("audio/wav");
    expect(t.params.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    const wav = atob(t.params.audio);
    expect(wav.slice(0, 4)).toBe("RIFF");
    expect(wav.length).toBe(44 + tone().length * 2);
    // Nothing was sent to the chat; nothing waits for a reload.
    expect(asked.some((a) => a.method === "session/prompt")).toBe(false);
    expect(sessionStorage.getItem("localcode.voice.pending")).toBeNull();
  });

  it("keeps the text on the chat's draft when no composer shows it", async () => {
    fakeMic();
    handlers["_localcode/voice/transcribe"] = () => ({ text: "  and the lexer  " });
    ui.keepDraft("c1", "fix the parser", []);
    await voice.startDictation("c1");
    await speak();
    await voice.stopDictation();
    expect(ui.draftOf("c1").text).toBe("fix the parser and the lexer");
    ui.keepDraft("c1", "", []);
  });

  it("drops a click that is too short to be speech, without sending anything", async () => {
    const mic = fakeMic();
    await voice.startDictation("c1");
    await voice.stopDictation();
    expect(mic.aborted).toBe(1);
    expect(transcribes()).toHaveLength(0);
    expect(voice.voice.value.phase).toBe("idle");
  });

  it("says clearly when the microphone is denied", async () => {
    fakeMic({ fail: "denied" });
    await voice.startDictation("c1");
    expect(voice.voice.value.phase).toBe("idle");
    expect(ui.statusNote.value).toMatch(/Microphone access was denied/);
  });

  it("tells the server's failure as the agent words it", async () => {
    fakeMic();
    handlers["_localcode/voice/transcribe"] = () => { throw { code: -32603, message: "Could not reach the transcription server at 127.0.0.1:8080. Is it running?", data: { code: "unreachable" } }; };
    await voice.startDictation("c1");
    await speak();
    await voice.stopDictation();
    expect(ui.statusNote.value).toMatch(/Could not reach the transcription server/);
    expect(voice.voice.value.phase).toBe("idle");
  });

  it("keeps the id when the line drops without an answer (a reload starting), and tells it", async () => {
    fakeMic();
    handlers["_localcode/voice/transcribe"] = () => { throw { code: -32603, message: "The LocalCode agent stopped." }; };
    await voice.startDictation("c1");
    await speak();
    await voice.stopDictation();
    const id = transcribes()[0].params.id;
    expect(JSON.parse(sessionStorage.getItem("localcode.voice.pending")!)).toEqual({ id, chatId: "c1" });
    expect(voice.voice.value.phase).toBe("idle");
    expect(ui.statusNote.value).toBe("The LocalCode agent stopped.");
  });

  it("forgets the id once the agent said why it failed", async () => {
    fakeMic();
    handlers["_localcode/voice/transcribe"] = () => { throw { code: -32603, message: "The transcription server answered 500", data: { code: "server" } }; };
    await voice.startDictation("c1");
    await speak();
    await voice.stopDictation();
    expect(sessionStorage.getItem("localcode.voice.pending")).toBeNull();
  });

  it("Esc drops a recording: the microphone goes, nothing is sent", async () => {
    const mic = fakeMic();
    await voice.startDictation("c1");
    expect(voice.cancelDictation()).toBe(true);
    expect(mic.aborted).toBe(1);
    expect(voice.voice.value.phase).toBe("idle");
    expect(transcribes()).toHaveLength(0);
    expect(voice.cancelDictation()).toBe(false);
  });

  it("Esc lets a running transcription go: the agent is told, the text never lands", async () => {
    fakeMic();
    let finish!: (v: unknown) => void;
    handlers["_localcode/voice/transcribe"] = () => new Promise((r) => { finish = r; });
    handlers["_localcode/voice/cancel"] = () => ({});
    const got: string[] = [];
    const off = voice.voiceTarget("c1", (t) => got.push(t));
    await voice.startDictation("c1");
    await speak();
    const run = voice.stopDictation();
    await vi.waitFor(() => expect(transcribes()).toHaveLength(1));
    expect(voice.voice.value.phase).toBe("transcribing");
    expect(voice.cancelDictation()).toBe(true);
    await vi.waitFor(() => expect(asked.some((a) => a.method === "_localcode/voice/cancel")).toBe(true));
    finish({ text: "too late" });
    await run;
    off();
    expect(got).toEqual([]);
    expect(voice.voice.value.phase).toBe("idle");
  });

  it("ends the recording when the window loses the focus, and transcribes what was said", async () => {
    const mic = fakeMic();
    handlers["_localcode/voice/transcribe"] = () => ({ text: "said before leaving" });
    await voice.startDictation("c1");
    await speak();
    window.dispatchEvent(new Event("blur"));
    await vi.waitFor(() => expect(voice.voice.value.phase).toBe("idle"));
    expect(mic.stopped).toBe(1);
    expect(transcribes()).toHaveLength(1);
    expect(ui.draftOf("c1").text).toBe("said before leaving");
    ui.keepDraft("c1", "", []);
    // Listening ended with the recording: a later blur does nothing.
    window.dispatchEvent(new Event("blur"));
    expect(mic.opened).toBe(1);
  });

  it("lets the microphone go at once when the page goes (a reload)", async () => {
    const mic = fakeMic();
    await voice.startDictation("c1");
    await speak();
    window.dispatchEvent(new Event("pagehide"));
    expect(mic.aborted).toBe(1);
    expect(voice.voice.value.phase).toBe("idle");
    expect(transcribes()).toHaveLength(0);
    // Nothing of a recording outlives the page.
    expect(sessionStorage.getItem("localcode.voice.pending")).toBeNull();
  });

  it("drops the microphone it got when the user gave up while it was asked for", async () => {
    let grant!: () => void;
    let aborted = 0;
    voice.setMicForTests(() => new Promise((r) => { grant = () => r({ level: () => 0, stop: async () => new Uint8Array(), abort: () => { aborted++; } }); }));
    const start = voice.startDictation("c1");
    expect(voice.voice.value.phase).toBe("starting");
    voice.cancelDictation();
    grant();
    await start;
    expect(aborted).toBe(1);
    expect(voice.voice.value.phase).toBe("idle");
  });

  it("records in one chat at a time", async () => {
    const mic = fakeMic();
    await voice.startDictation("c1");
    await voice.startDictation("c2");
    expect(mic.opened).toBe(1);
    expect(voice.voice.value.chatId).toBe("c1");
  });
});

// Last in this file: after it the page counts as going.
describe("a reload while it transcribes", () => {
  it("keeps the transcription's id for the next page, though the request fails as the page goes", async () => {
    fakeMic();
    let fail!: (e: unknown) => void;
    handlers["_localcode/voice/transcribe"] = () => new Promise((_, reject) => { fail = reject; });
    await voice.startDictation("c1");
    await speak();
    const run = voice.stopDictation();
    await vi.waitFor(() => expect(transcribes()).toHaveLength(1));
    const kept = sessionStorage.getItem("localcode.voice.pending");
    expect(JSON.parse(kept!)).toEqual({ id: transcribes()[0].params.id, chatId: "c1" });
    window.dispatchEvent(new Event("pagehide"));
    fail({ code: -32603, message: "connection closed" });
    await run;
    expect(sessionStorage.getItem("localcode.voice.pending")).toBe(kept);
    expect(ui.statusNote.value).toBeNull();
  });
});

describe("the shortcut", () => {
  it("is Ctrl+Shift+D (Cmd on a Mac)", async () => {
    const { shortcutOf } = await import("../keys");
    const key = (o: Partial<KeyboardEvent>) => ({ key: "D", ctrlKey: false, metaKey: false, shiftKey: true, altKey: false, isComposing: false, ...o }) as KeyboardEvent;
    expect(shortcutOf(key({ ctrlKey: true }), false)).toBe("dictate");
    expect(shortcutOf(key({ metaKey: true }), true)).toBe("dictate");
    expect(shortcutOf(key({ ctrlKey: true, shiftKey: false, key: "d" }), false)).toBeNull();
  });
});
