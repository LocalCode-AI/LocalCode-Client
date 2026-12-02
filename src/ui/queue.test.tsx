// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The agent side is faked: what the composer and the cards ask for is recorded.
const calls = vi.hoisted(() => ({
  sends: [] as Array<{ text: string; files: unknown[] }>,
  queued: [] as Array<{ id: string; text: string; files: unknown[] }>,
  steers: [] as Array<{ id: string; text: string }>,
  steerAnswer: "steered" as "steered" | "idle" | { error: string },
  removed: [] as string[],
  edited: [] as Array<{ id: string; text: string }>,
  resumed: 0,
  notes: [] as string[],
}));
vi.mock("../state/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/app")>()),
  send: async (text: string, files: unknown[], onStart?: () => void) => { calls.sends.push({ text, files }); onStart?.(); return true; },
  queueSend: async (id: string, text: string, files: unknown[], onStart?: () => void) => { calls.queued.push({ id, text, files }); onStart?.(); return true; },
  noteInActiveChat: (text: string) => { calls.notes.push(text); },
}));
vi.mock("../state/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/queue")>()),
  steer: async (id: string, text: string) => { calls.steers.push({ id, text }); return calls.steerAnswer; },
  removeQueued: async (_c: string, id: string) => { calls.removed.push(id); return null; },
  editQueued: async (_c: string, id: string, text: string) => { calls.edited.push({ id, text }); return null; },
  resumeQueue: async () => { calls.resumed++; return null; },
}));

const app = await import("../state/app");
const ui = await import("../state/ui");
const queue = await import("../state/queue");
const { Composer } = await import("./Composer");
const { QueueBar, keepRows } = await import("./QueueBar");
const { SteerStep } = await import("./Message");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.sends.length = 0; calls.queued.length = 0; calls.steers.length = 0; calls.removed.length = 0; calls.edited.length = 0;
  calls.resumed = 0; calls.notes.length = 0; calls.steerAnswer = "steered";
});
afterEach(() => {
  render(null, root);
  root.remove();
  queue.chatQueues.value = new Map();
});

const field = () => root.querySelector<HTMLTextAreaElement>(".composer textarea")!;
const type = (text: string) => act(() => {
  field().value = text;
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (el: Element, k: string, mods: KeyboardEventInit = {}) =>
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const working = (id: string) => act(() => {
  app.activeId.value = id;
  app.chatState(id).value = { ...app.chatState(id).value, running: true };
});
const file = (name: string) => ({ type: "resource_link" as const, uri: `file:///p/${name}`, name });

describe("the composer while a LocalCode chat works", () => {
  it("Enter queues the message and clears the draft; the placeholder says so", async () => {
    await working("w1");
    await act(() => { render(<Composer chatId="w1" cwd="/p" />, root); });
    expect(field().placeholder).toBe("Queue a message…");
    await type("and then the readme");
    await key(field(), "Enter");
    await settle();
    expect(calls.queued).toEqual([{ id: "w1", text: "and then the readme", files: [] }]);
    expect(calls.sends).toEqual([]);
    expect(field().value).toBe("");
  });

  it("the command key with Enter steers; a turn that ended meanwhile gets it as a message", async () => {
    await working("w2");
    await act(() => { render(<Composer chatId="w2" cwd="/p" />, root); });
    await type("use the other file");
    await key(field(), "Enter", { ctrlKey: true, metaKey: true });
    await settle();
    expect(calls.steers).toEqual([{ id: "w2", text: "use the other file" }]);
    expect(field().value).toBe("");

    calls.steerAnswer = "idle";
    await type("too late");
    await key(field(), "Enter", { ctrlKey: true, metaKey: true });
    await settle();
    expect(calls.sends.map((s) => s.text)).toEqual(["too late"]);
  });

  it("shows Queue and Steer with the first character; Steer refuses files and says why", async () => {
    await working("w3");
    await act(() => { render(<Composer chatId="w3" cwd="/p" />, root); });
    const actions = () => root.querySelector(".queue-actions")!;
    expect(actions().classList.contains("is-shown")).toBe(false);
    await type("x");
    expect(actions().classList.contains("is-shown")).toBe(true);
    const [queueButton, steerButton] = [...actions().querySelectorAll("button")];
    expect(queueButton.textContent).toContain("Queue");
    await act(() => { queueButton.click(); });
    await settle();
    expect(calls.queued.map((q) => q.text)).toEqual(["x"]);

    await type("with a file");
    await act(() => { ui.addAttachments([file("a.ts")]); });
    expect(steerButton.disabled).toBe(true);
    await key(field(), "Enter", { ctrlKey: true, metaKey: true });
    expect(calls.steers).toEqual([]);
    expect(calls.notes).toEqual(["Files go with a queued message, not a steer. Enter queues it."]);
    await act(() => { ui.attachments.value = []; });
  });

  it("a chat with another agent still waits for its turn: no queue, no steer", async () => {
    await working("w4");
    await act(() => { render(<Composer chatId="w4" cwd="/p" agent="claude" />, root); });
    expect(root.querySelector(".queue-actions")).toBeNull();
    await type("hello");
    await key(field(), "Enter", { ctrlKey: true });
    await key(field(), "Enter");
    await settle();
    expect(calls.queued).toEqual([]);
    expect(calls.steers).toEqual([]);
  });
});

describe("the waiting messages above the composer", () => {
  const show = (id: string, paused: boolean, items: object[]) => act(() => {
    queue.chatQueues.value = new Map([[id, { paused, items: items as never }]]);
  });

  it("draws a quiet card for each, a steer with its next step, and nothing when none wait", async () => {
    await act(() => { render(<QueueBar id="b1" />, root); });
    expect(root.querySelector(".queue")).toBeNull();
    await show("b1", false, [
      { id: "q3", text: "use b", kind: "steer" },
      { id: "q1", text: "fix the tests", kind: "prompt" },
      { id: "q2", text: "from them", kind: "prompt", from: "Bob" },
    ]);
    const cards = [...root.querySelectorAll(".queued")];
    expect(cards.map((c) => c.querySelector(".queued-label")!.textContent)).toEqual(["Steering", "Queued", "From Bob"]);
    expect(cards[0].querySelector(".queued-when")?.textContent).toBe("next step");
    // A steer on its way cannot be taken back; another agent's message can be removed, not edited.
    expect(cards[0].querySelector(".queued-actions")).toBeNull();
    expect(cards[1].querySelector(".text-button")?.textContent).toBe("Edit");
    expect(cards[2].querySelector(".text-button")).toBeNull();
    expect(root.querySelector(".queue-paused")).toBeNull();
  });

  it("paused: says so, and Resume sends them on", async () => {
    await act(() => { render(<QueueBar id="b2" />, root); });
    await show("b2", true, [{ id: "q1", text: "waiting", kind: "prompt" }]);
    expect(root.querySelector(".queue-paused")?.textContent).toContain("Paused. Nothing goes out until you resume.");
    await act(() => { root.querySelector<HTMLButtonElement>(".queue-paused .text-button")!.click(); });
    await settle();
    expect(calls.resumed).toBe(1);
  });

  it("removes one, and edits one in place: Enter saves, Escape undoes without stopping the task", async () => {
    await act(() => { render(<QueueBar id="b3" />, root); });
    await show("b3", false, [{ id: "q1", text: "typo", kind: "prompt" }, { id: "q2", text: "drop me", kind: "prompt" }]);
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".queued-remove")[1].click(); });
    await settle();
    expect(calls.removed).toEqual(["q2"]);

    await act(() => { root.querySelector<HTMLButtonElement>(".queued .text-button")!.click(); });
    const edit = () => root.querySelector<HTMLTextAreaElement>(".queued-edit")!;
    expect(edit().value).toBe("typo");
    let escape: KeyboardEvent | null = null;
    await act(() => {
      escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      edit().dispatchEvent(escape);
    });
    // The window's Escape stops the task only when nobody took it (keys.ts).
    expect(escape!.defaultPrevented).toBe(true);
    expect(root.querySelector(".queued-edit")).toBeNull();
    expect(calls.edited).toEqual([]);

    await act(() => { root.querySelector<HTMLButtonElement>(".queued .text-button")!.click(); });
    await act(() => { edit().value = "fixed"; edit().dispatchEvent(new Event("input", { bubbles: true })); });
    await key(edit(), "Enter");
    await settle();
    expect(calls.edited).toEqual([{ id: "q1", text: "fixed" }]);
  });

  it("keeps a message that left in its place for its way out", () => {
    const a = { id: "a", text: "a", kind: "prompt" as const };
    const b = { id: "b", text: "b", kind: "prompt" as const };
    const c = { id: "c", text: "c", kind: "prompt" as const };
    const first = keepRows([], [a, b, c]);
    const next = keepRows(first, [a, c]);
    expect(next.map((r) => [r.item.id, r.open])).toEqual([["a", true], ["b", false], ["c", true]]);
    // Back again (an edit): open where it is.
    expect(keepRows(next, [a, b, c]).map((r) => [r.item.id, r.open])).toEqual([["a", true], ["b", true], ["c", true]]);
  });
});

describe("a steer on the thread", () => {
  it("is your knot with your words", async () => {
    await act(() => { render(<SteerStep item={{ type: "steer", id: "i3", text: "use b" }} />, root); });
    expect(root.querySelector(".step-steer .steer-label")?.textContent).toBe("You, steering");
    expect(root.querySelector(".steer-text")?.textContent).toBe("use b");
  });
});
