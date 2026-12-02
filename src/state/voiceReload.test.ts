// @vitest-environment jsdom
// The page reloads while the agent transcribes a dictation (the agent process outlives the page):
// the new page finds the transcription's id in sessionStorage, asks the agent for its text
// (`_localcode/voice/result`) and puts it on the chat's draft, so nothing that was said is lost.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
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

let release!: () => void;
const resultAsked = new Promise<void>((r) => { release = r; });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c1", title: "One", cwd: "/repo", mode: "build", kind: "code", updatedAt: 1 }],
  "_localcode/settings/get": () => ({ groups: [], settings: [{ id: "voice.url", group: "Integrations", label: "transcription server", hint: "", kind: "text", value: "http://127.0.0.1:8080", raw: "http://127.0.0.1:8080" }] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/agents/kinds": () => [],
  "_localcode/info": () => ({ version: "0.0.0" }),
  "_localcode/voice/result": async (p: any) => {
    release();
    // Still transcribing for a moment after the reload.
    await new Promise((r) => setTimeout(r, 30));
    return p.id === "dictation-abc-1" ? { text: "what I said before the reload" } : null;
  },
});

const app = await import("./app");
const ui = await import("./ui");
const voice = await import("./voice");

beforeAll(async () => {
  // The page that reloaded was transcribing a dictation for chat c1.
  sessionStorage.setItem("localcode.voice.pending", JSON.stringify({ id: "dictation-abc-1", chatId: "c1" }));
  ui.keepDraft("c1", "Please", []);
  await app.start();
});
afterAll(() => sessionStorage.clear());

describe("a reload while a dictation is transcribed", () => {
  it("shows it as still transcribing, then puts the text on the chat's draft", async () => {
    await resultAsked;
    expect(voice.voice.value).toMatchObject({ phase: "transcribing", chatId: "c1" });
    await vi.waitFor(() => expect(voice.voice.value.phase).toBe("idle"));
    expect(ui.draftOf("c1").text).toBe("Please what I said before the reload");
    expect(asked.filter((a) => a.method === "_localcode/voice/result")).toEqual([{ method: "_localcode/voice/result", params: { id: "dictation-abc-1" } }]);
    // Nothing is sent again to the server: the agent kept the one transcription.
    expect(asked.some((a) => a.method === "_localcode/voice/transcribe")).toBe(false);
  });

  it("forgets it once delivered, so the next reload does not deliver it twice", () => {
    expect(sessionStorage.getItem("localcode.voice.pending")).toBeNull();
  });
});
