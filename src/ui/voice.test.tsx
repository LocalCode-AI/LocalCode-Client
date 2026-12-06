// @vitest-environment jsdom
// The mic button (VoiceButton.tsx): dim and leading to the setting without a server; while it
// records a calm meter and the time, while it transcribes a breathing knot. Dictation itself is
// faked here (state/voice.ts has its own tests).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ toggled: [] as string[] }));
vi.mock("../state/voice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/voice")>()),
  toggleDictation: (id: string) => { calls.toggled.push(id); },
}));

const app = await import("../state/app");
const ui = await import("../state/ui");
const voice = await import("../state/voice");
const { VoiceButton } = await import("./VoiceButton");

const setting = (raw: string) => ({ groups: [], settings: [{ id: "voice.url", group: "Integrations", label: "transcription server", hint: "", kind: "text", value: raw || "off", raw }] }) as any;

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.toggled.length = 0;
});
afterEach(() => {
  render(null, root);
  root.remove();
  voice.voice.value = { phase: "idle", chatId: null, startedAt: 0 };
  app.page.value = "chat";
  ui.focusSetting.value = null;
});

const button = () => root.querySelector<HTMLButtonElement>(".voice-button")!;
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const show = (chatId = "c1") => act(() => { render(<VoiceButton chatId={chatId} />, root); });

describe("the mic button", () => {
  it("without a server is dim, says why, and leads to the setting instead of recording", async () => {
    app.settings.value = setting("");
    await show();
    const b = button();
    expect(b.classList.contains("is-off")).toBe(true);
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.getAttribute("aria-label")).toBe("Dictate (not set up)");
    expect(b.title).toBe("Dictation needs your Whisper server: set it in Settings");
    await click(b);
    expect(calls.toggled).toEqual([]);
    expect(app.page.value).toBe("settings");
    expect(ui.focusSetting.value).toBe("voice.url");
  });

  it("is ready without a server of yours when the app brings its own speech recognition", async () => {
    app.settings.value = setting("");
    voice.voiceBuiltin.value = true;
    try {
      await show();
      expect(button().classList.contains("is-off")).toBe(false);
      expect(button().getAttribute("aria-label")).toBe("Dictate");
    } finally {
      voice.voiceBuiltin.value = false;
    }
  });

  it("with a server dictates into its own chat, with the shortcut in its title", async () => {
    app.settings.value = setting("http://127.0.0.1:8080");
    await show();
    const b = button();
    expect(b.classList.contains("is-off")).toBe(false);
    expect(b.getAttribute("aria-label")).toBe("Dictate");
    expect(b.title).toMatch(/^Dictate \((Ctrl|Cmd)\+Shift\+D\)$/);
    await click(b);
    expect(calls.toggled).toEqual(["c1"]);
  });

  it("while recording shows Stop, the meter and the time", async () => {
    app.settings.value = setting("http://127.0.0.1:8080");
    voice.voice.value = { phase: "recording", chatId: "c1", startedAt: Date.now() - 7_000 };
    await show();
    const b = button();
    expect(b.classList.contains("is-recording")).toBe(true);
    expect(b.getAttribute("aria-pressed")).toBe("true");
    expect(b.getAttribute("aria-label")).toBe("Stop and transcribe");
    expect(root.querySelectorAll(".voice-bar")).toHaveLength(5);
    expect(root.querySelector(".voice-time")?.textContent).toBe("0:07");
    expect(root.querySelector(".voice-meter")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("while transcribing shows a breathing knot and lets you stop it", async () => {
    app.settings.value = setting("http://127.0.0.1:8080");
    voice.voice.value = { phase: "transcribing", chatId: "c1", startedAt: 0 };
    await show();
    expect(root.querySelector(".voice-knot")).not.toBeNull();
    expect(root.querySelector(".voice-label")?.textContent).toBe("Transcribing");
    expect(button().getAttribute("aria-label")).toBe("Stop transcribing");
  });

  it("in another chat's composer is held while one chat records", async () => {
    app.settings.value = setting("http://127.0.0.1:8080");
    voice.voice.value = { phase: "recording", chatId: "c1", startedAt: Date.now() };
    await show("c2");
    expect(button().disabled).toBe(true);
    expect(button().title).toBe("Dictating in another chat");
    expect(root.querySelector(".voice-meter")).toBeNull();
  });
});
