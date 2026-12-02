// @vitest-environment jsdom
// The quick entry window: a line for the question, where it goes, the answer below, and the ways
// out (Esc, a click elsewhere, the shortcut again, "Open in LocalCode"). The main window and the
// shell are a fake port here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickPort } from "./port";
import { QUICK_EVENTS as EV, type QuickInit, type QuickSnapshot } from "./protocol";
import { QuickEntry } from "./QuickEntry";

let root: HTMLDivElement;
let listeners: Map<string, (p: unknown) => void>;
let toMain: Array<{ event: string; payload: any }>;
let invoked: Array<{ cmd: string; args: any }>;
let closeOnBlur = true;

const port = (): QuickPort => ({
  on(event, cb) { listeners.set(event, cb); return () => listeners.delete(event); },
  toMain(event, payload) { toMain.push({ event, payload }); },
  invoke: async (cmd, args) => {
    invoked.push({ cmd, args });
    return (cmd === "quick_get" ? { closeOnBlur } : undefined) as never;
  },
});
const fromMain = (event: string, payload?: unknown) => act(() => { listeners.get(event)!(payload ?? null); });
const sent = (event: string) => toMain.filter((m) => m.event === event);
const calls = (cmd: string) => invoked.filter((i) => i.cmd === cmd);
const field = () => root.querySelector<HTMLTextAreaElement>(".quick-field")!;
const type = (text: string) => act(() => {
  field().value = text;
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (k: string, extra: KeyboardEventInit = {}) => act(() => {
  field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
});
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text));

const places: QuickInit["places"] = [
  { key: "chat", label: "Quick chat", hint: "No folder, no tools", target: { kind: "chat" } },
  { key: "project:C:\\work\\web", label: "web", hint: "C:\\work\\web", target: { kind: "project", cwd: "C:\\work\\web" } },
];
const snap = (over: Partial<QuickSnapshot>): QuickSnapshot => ({
  chatId: "s1", title: "Closures", place: "Quick chat", turns: [{ question: "What is a closure?", answer: "" }], step: null, status: "running", error: null, ...over,
});

const mount = async () => {
  await act(() => { render(<QuickEntry port={port()} />, root); });
  await fromMain(EV.init, { places, snapshot: null, down: null });
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  // Motion off: what leaves is gone at once.
  document.body.classList.add("no-motion");
  listeners = new Map();
  toMain = [];
  invoked = [];
  closeOnBlur = true;
  localStorage.clear();
});
afterEach(() => { render(null, root); root.remove(); });

describe("the quick entry window", () => {
  it("says hello to the main window and shows where it asks", async () => {
    await mount();
    expect(sent(EV.hello)).toHaveLength(1);
    expect(root.querySelector(".quick-place")!.textContent).toBe("Quick chat");
    expect(field().placeholder).toBe("Ask LocalCode");
    expect(document.activeElement).toBe(field());
  });

  it("asks in the place picked, which it remembers", async () => {
    await mount();
    await act(() => { root.querySelector<HTMLButtonElement>(".quick-place")!.click(); });
    expect([...root.querySelectorAll(".picker-item .picker-label")].map((x) => x.textContent)).toEqual(["Quick chat", "web"]);
    await key("ArrowDown");
    await key("Enter");
    expect(root.querySelector(".picker")).toBeNull();
    expect(field().placeholder).toBe("Ask about web");
    expect(localStorage.getItem("localcode.quick.place")).toBe("project:C:\\work\\web");
    await type("Why does the build fail?");
    await key("Enter");
    expect(sent(EV.ask)).toEqual([{ event: EV.ask, payload: { text: "Why does the build fail?", target: { kind: "project", cwd: "C:\\work\\web" }, images: [], followUp: false } }]);
    // The question shows at once and the field is empty again.
    expect(field().value).toBe("");
    expect(root.querySelector(".quick-q")!.textContent).toBe("Why does the build fail?");
    expect(root.querySelector(".quick-status")!.textContent).toBe("Starting a chat");
  });

  it("does not send on Shift+Enter, nor an empty question", async () => {
    await mount();
    await key("Enter");
    await type("two\nlines");
    await key("Enter", { shiftKey: true });
    expect(sent(EV.ask)).toEqual([]);
  });

  it("shows the answer as it streams, what the agent does, and then the ways on", async () => {
    await mount();
    await fromMain(EV.state, snap({ step: "Read notes.md" }));
    expect(root.querySelector(".quick-status")!.textContent).toBe("Read notes.md");
    expect(root.querySelector(".quick-knot")!.classList.contains("is-running")).toBe(true);
    expect(button("Stop")).toBeTruthy();
    await act(() => button("Stop")!.click());
    expect(sent(EV.stop)).toHaveLength(1);
    await fromMain(EV.state, snap({ turns: [{ question: "What is a closure?", answer: "A function that **keeps** its scope." }], status: "done" }));
    expect(root.querySelector(".quick-a")!.textContent).toContain("A function that keeps its scope.");
    expect(root.querySelector(".quick-a strong")!.textContent).toBe("keeps");
    expect(root.querySelector(".quick-knot")!.classList.contains("is-done")).toBe(true);
    // In a chat the place is fixed and the next question is a follow-up.
    expect(root.querySelector(".quick-place")).toBeNull();
    expect(root.querySelector(".quick-place-fixed")!.textContent).toBe("Quick chat");
    expect(field().placeholder).toBe("Ask a follow-up");
    await type("And in loops?");
    await key("Enter");
    expect(sent(EV.ask)[0].payload).toMatchObject({ text: "And in loops?", followUp: true });
    expect([...root.querySelectorAll(".quick-q")].map((q) => q.textContent)).toEqual(["What is a closure?", "And in loops?"]);
  });

  it("does not ask again while an answer is still coming", async () => {
    await mount();
    await fromMain(EV.state, snap({ status: "running" }));
    await type("Next");
    await key("Enter");
    expect(sent(EV.ask)).toEqual([]);
    expect(field().value).toBe("Next");
  });

  it("hands the chat over to LocalCode, and a blur on the way does not close it first", async () => {
    await mount();
    await fromMain(EV.state, snap({ status: "done", turns: [{ question: "Q", answer: "A" }] }));
    await act(() => button("Open in LocalCode")!.click());
    expect(calls("quick_hand_over")).toEqual([{ cmd: "quick_hand_over", args: { chatId: "s1" } }]);
    await act(() => { window.dispatchEvent(new Event("blur")); });
    expect(calls("quick_hide")).toEqual([]);
    // Ctrl+O does the same.
    await key("o", { ctrlKey: true });
    expect(calls("quick_hand_over")).toHaveLength(2);
  });

  it("sends you to LocalCode to answer a question the agent waits on", async () => {
    await mount();
    await fromMain(EV.state, snap({ status: "waiting" }));
    expect(root.querySelector(".quick-status")!.textContent).toContain("Waits for your answer in LocalCode");
    expect(root.querySelector(".quick-knot")!.classList.contains("is-waiting")).toBe(true);
    await act(() => button("Answer")!.click());
    expect(calls("quick_hand_over")[0].args).toEqual({ chatId: "s1" });
  });

  it("says why when nothing could be asked", async () => {
    await act(() => { render(<QuickEntry port={port()} />, root); });
    await fromMain(EV.init, { places, snapshot: null, down: "The agent is not running. Open LocalCode to start it." });
    expect(root.querySelector(".quick-note")!.textContent).toBe("The agent is not running. Open LocalCode to start it.");
    await fromMain(EV.state, snap({ chatId: null, status: "error", error: "The folder does not exist." }));
    expect(root.querySelector('.quick-status[role="alert"]')!.textContent).toBe("The folder does not exist.");
    expect(root.querySelector(".quick-knot")!.classList.contains("is-failed")).toBe(true);
    // Without a chat there is nothing to open in LocalCode.
    expect(button("Open in LocalCode")).toBeUndefined();
  });

  it("starts over with Ctrl+N once an answer is done", async () => {
    await mount();
    await fromMain(EV.state, snap({ status: "done", turns: [{ question: "Q", answer: "A" }] }));
    await key("n", { ctrlKey: true });
    expect(sent(EV.reset)).toHaveLength(1);
    expect(root.querySelector(".quick-turns")).toBeNull();
    expect(root.querySelector(".quick-place")).not.toBeNull();
  });

  it("goes with Esc, with a click elsewhere, and with the shortcut again", async () => {
    await mount();
    await key("Escape");
    expect(calls("quick_hide")).toHaveLength(1);
    await act(() => { window.dispatchEvent(new Event("blur")); });
    expect(calls("quick_hide")).toHaveLength(2);
    await fromMain(EV.dismiss);
    expect(calls("quick_hide")).toHaveLength(3);
  });

  it("stays on a click elsewhere when that is turned off", async () => {
    closeOnBlur = false;
    await mount();
    await act(() => { window.dispatchEvent(new Event("blur")); });
    expect(calls("quick_hide")).toEqual([]);
  });

  it("closes the places list first on Esc", async () => {
    await mount();
    await key("p", { ctrlKey: true });
    expect(root.querySelector(".picker")).not.toBeNull();
    await key("Escape");
    expect(root.querySelector(".picker")).toBeNull();
    expect(calls("quick_hide")).toEqual([]);
  });

  it("comes back empty after a while once its answer is done, but keeps one that still runs", async () => {
    await mount();
    await fromMain(EV.state, snap({ status: "done", turns: [{ question: "Q", answer: "A" }] }));
    await key("Escape");
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 3 * 60 * 1000);
    await fromMain(EV.shown);
    expect(sent(EV.reset)).toHaveLength(1);
    expect(root.querySelector(".quick-turns")).toBeNull();
    // A hello on each show, for the newest places.
    expect(sent(EV.hello)).toHaveLength(2);
    await fromMain(EV.state, snap({ status: "running" }));
    await key("Escape");
    clock.mockReturnValue(now + 10 * 60 * 1000);
    await fromMain(EV.shown);
    expect(sent(EV.reset)).toHaveLength(1);
    expect(root.querySelector(".quick-turns")).not.toBeNull();
    clock.mockRestore();
  });

  it("takes a picture from the clipboard along with the question", async () => {
    await mount();
    const paste = (files: File[], text = false) => act(async () => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", {
        value: { types: text ? ["text/plain", "Files"] : ["Files"], items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })) },
      });
      field().dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 20));
    });
    await paste([new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" })]);
    // Reading the file takes a moment, longer on a busy machine: wait for it rather than a fixed time.
    await vi.waitFor(() => expect(root.querySelectorAll(".quick-picture")).toHaveLength(1));
    // Text on the clipboard is pasted as text, not as a picture.
    await paste([new File([new Uint8Array([1])], "x.png", { type: "image/png" })], true);
    expect(root.querySelectorAll(".quick-picture")).toHaveLength(1);
    // Other kinds stay out, with a word why.
    await paste([new File(["<svg/>"], "x.svg", { type: "image/svg+xml" })]);
    expect(root.querySelector(".quick-note")!.textContent).toBe("Only PNG, JPEG, GIF and WebP pictures can go along.");
    await type("What is on this?");
    await key("Enter");
    expect(sent(EV.ask)[0].payload.images).toEqual([{ data: "AQID", mimeType: "image/png" }]);
    expect(root.querySelectorAll(".quick-picture")).toHaveLength(0);
  });

  it("asks the main window again after its own reload, and shows the chat it still has", async () => {
    await mount();
    render(null, root);
    toMain = [];
    await act(() => { render(<QuickEntry port={port()} />, root); });
    expect(sent(EV.hello)).toHaveLength(1);
    await fromMain(EV.init, { places, snapshot: snap({ turns: [{ question: "Q", answer: "Half an ans" }] }), down: null });
    expect(root.querySelector(".quick-a")!.textContent).toContain("Half an ans");
    expect(root.querySelector(".quick-knot")!.classList.contains("is-running")).toBe(true);
  });
});
