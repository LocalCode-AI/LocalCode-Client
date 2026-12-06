// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextReport } from "../acp/types";

// The agent's answers; each test sets what `_localcode/context` returns.
const calls: Array<{ method: string; params: any }> = [];
let answer: (method: string, params: any) => unknown = () => REPORT;
let running = true;
const fakeClient = { request: vi.fn(async (method: string, params?: unknown) => { calls.push({ method, params }); const a = answer(method, params); if (a instanceof Error) throw a; return a; }) };
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  agentClient: () => (running ? fakeClient : null),
}));

const state = await import("../state/context");
const { ContextMeter } = await import("./ContextMeter");
const { Composer } = await import("./Composer");
const app = await import("../state/app");

const REPORT: ContextReport = {
  parts: [
    { id: "system", label: "System prompt", tokens: 980, detail: "build mode" },
    { id: "rules", label: "Project rules", tokens: 50, detail: "LOCALCODE.md, CLAUDE.md" },
    { id: "skills", label: "Skills", tokens: 0, detail: "" },
    { id: "tools", label: "Tools", tokens: 1800, detail: "32 tools, 4 from MCP, native" },
    { id: "history", label: "Conversation", tokens: 3200, detail: "12 messages" },
    { id: "attachments", label: "Attachments", tokens: 0, detail: "" },
  ],
  total: 6030,
  limit: 8000,
  lastRequest: 5900,
  native: true,
};

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  calls.length = 0;
  answer = () => REPORT;
  running = true;
  state.contextOpen.value = null;
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const show = async (usage: { used: number; size: number } | null = { used: 5900, size: 8000 }, chatId = "c1") => {
  await act(async () => { render(<ContextMeter chatId={chatId} usage={usage} />, root); });
  await flush();
};
const openIt = async () => {
  await act(async () => { $("button.context-button")!.click(); });
  await flush();
};

describe("context meter", () => {
  it("is the token counter, as a button that says what it opens", async () => {
    await show();
    const b = $("button.context-button")!;
    expect(b.textContent).toBe("5.9k / 8k");
    expect(b.getAttribute("aria-label")).toBe("5.9k of 8k tokens of context used. Show what fills it");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect($(".context-panel")).toBeNull();
  });

  it("opens the breakdown for its chat: headline, a bar part per used part, and each part with its detail", async () => {
    await show();
    await openIt();
    expect(calls).toEqual([{ method: "_localcode/context", params: { sessionId: "c1" } }]);
    expect($("button.context-button")!.getAttribute("aria-expanded")).toBe("true");
    const panel = $(".context-panel")!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.querySelector(".context-sum")!.textContent).toBe("~6k of 8k tokens75%");
    // Empty parts take no room on the bar, but stay in the list.
    expect($$(".context-seg").map((s) => s.dataset.part)).toEqual(["system", "rules", "tools", "history"]);
    expect($$(".context-seg")[3].style.width).toBe("40%");
    const rows = $$(".context-part").map((li) => [li.querySelector(".context-label")!.textContent, li.querySelector(".context-detail")!.textContent, li.querySelector(".context-tokens")!.textContent]);
    expect(rows).toEqual([
      ["System prompt", "build mode", "980"],
      ["Project rules", "LOCALCODE.md, CLAUDE.md", "50"],
      ["Skills", "", "0"],
      ["Tools", "32 tools, 4 from MCP, native", "1.8k"],
      ["Conversation", "12 messages", "3.2k"],
      ["Attachments", "", "0"],
      ["Free", "", "2k"],
    ]);
    expect($$(".context-part.is-empty")).toHaveLength(2);
    expect(panel.querySelector(".context-note")!.textContent).toBe("Last request 5.9k tokens, as the model server counted them. Parts estimated at about 4 characters a token.");
  });

  it("marks a nearly full window in brass and a full one in red", async () => {
    answer = () => ({ ...REPORT, total: 7700 });
    await show();
    await openIt();
    expect($(".context-share")!.className).toBe("context-share is-full");
    answer = () => ({ ...REPORT, total: 6600 });
    await act(async () => { $("button.context-button")!.click(); });
    await openIt();
    expect($(".context-share")!.className).toBe("context-share is-high");
  });

  it("closes on a second click, a click elsewhere and Escape, and Escape then stops nothing", async () => {
    await show();
    await openIt();
    await act(async () => { $("button.context-button")!.click(); });
    expect($(".context-panel")).toBeNull();
    await openIt();
    await act(async () => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect($(".context-panel")).toBeNull();
    await openIt();
    // A click inside keeps it open.
    await act(async () => { $(".context-panel")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect($(".context-panel")).not.toBeNull();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { document.body.dispatchEvent(esc); });
    expect($(".context-panel")).toBeNull();
    // The window's own Escape (stop the task) sees it handled.
    expect(esc.defaultPrevented).toBe(true);
  });

  it("asks again when the chat used more context while it is open", async () => {
    await show();
    await openIt();
    await show({ used: 7000, size: 8000 });
    expect(calls).toHaveLength(2);
  });

  it("without a known window shows the estimate alone and no Free row", async () => {
    answer = () => ({ ...REPORT, limit: null, lastRequest: 0 });
    await show();
    await openIt();
    expect($(".context-sum")!.textContent).toBe("~6k tokens");
    expect($(".context-part.is-free")).toBeNull();
    expect($(".context-note")!.textContent).toBe("Parts estimated at about 4 characters a token.");
  });

  it("says why when there is no breakdown: an older agent, or none running", async () => {
    answer = () => new Error("Method not found: _localcode/context");
    await show();
    await openIt();
    expect($(".context-note")!.textContent).toBe(state.NO_CONTEXT);
    await act(async () => { state.closeContext(); });
    running = false;
    await openIt();
    expect($(".context-note")!.textContent).toBe("The agent is not running.");
  });

  it("opens from /context too, before the first request reported its usage", async () => {
    await show(null);
    expect($("button.context-button")).toBeNull();
    await act(async () => { state.toggleContext("c1"); });
    await flush();
    expect($(".context-panel .context-title")!.textContent).toBe("Context");
    // Another chat's breakdown stays closed here.
    await act(async () => { state.toggleContext("c2"); });
    expect($(".context-panel")).toBeNull();
  });
});

describe("context in the composer", () => {
  const field = () => root.querySelector("textarea")!;
  const type = (text: string) => act(() => {
    field().value = text;
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const commandNames = () => [...root.querySelectorAll(".picker-label")].map((l) => l.textContent);

  it("offers /context in a LocalCode chat, which opens the breakdown instead of sending", async () => {
    await act(() => { app.activeId.value = "c9"; });
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("/cont");
    expect(commandNames()).toContain("/context");
    await act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
    expect(state.contextOpen.value).toBe("c9");
    expect(field().value).toBe("");
    // The usage ring and the accept edits chip read their state once; nothing else is asked.
    expect(calls.map((c) => c.method).filter((m) => m !== "_localcode/usage" && m !== "_localcode/acceptEdits")).toEqual(["_localcode/context"]);
  });

  it("has no /context in a chat with another agent", async () => {
    await act(() => { app.activeId.value = "a9"; });
    await act(() => { render(<Composer cwd="/p" agent="claude" />, root); });
    await type("/cont");
    expect(commandNames()).not.toContain("/context");
  });
});
