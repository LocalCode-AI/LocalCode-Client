// @vitest-environment jsdom
// The terminal panel: tabs with their knots, closing and starting again, the edge, the keys the
// shell keeps, "Send selection to chat" (only on a click, into the message being written), and the
// colours from the theme. xterm.js itself is not drawn here (termView is faked); its key and theme
// rules are checked on their own.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary } from "../acp/types";
import type { Backlog, TermBackend, TermInfo } from "../state/terminal";

const mounted: number[] = [];
const disposed: number[] = [];
let selected = { text: "", cut: false };
vi.mock("./termView", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./termView")>()),
  mountView: async (id: number) => { mounted.push(id); },
  fitView: () => {},
  focusView: () => {},
  disposeView: (id: number) => { disposed.push(id); },
  selectionOf: () => selected,
}));

const app = await import("../state/app");
const ui = await import("../state/ui");
const t = await import("../state/terminal");
const keys = await import("../keys");
const { TerminalPanel, TerminalButton } = await import("./Terminal");
const { Composer } = await import("./Composer");
const view = await vi.importActual<typeof import("./termView")>("./termView");

function fakeBackend() {
  let next = 100;
  const calls: Array<[string, ...unknown[]]> = [];
  const b: TermBackend & { calls: typeof calls } = {
    calls,
    ready: Promise.resolve(),
    async open(cwd, label) { calls.push(["open", cwd, label]); return { id: ++next, cwd: cwd ?? "C:\\Users\\me", label, shell: "pwsh", exited: false, code: null }; },
    async write(id, d) { calls.push(["write", id, d]); },
    async resize() {},
    async close(id) { calls.push(["close", id]); },
    async list() { return []; },
    async attach(): Promise<Backlog> { return { seq: 0, text: "" }; },
    onData() {},
    onExit() {},
  };
  return b;
}

const chat = (id: string, extra: Partial<ChatSummary> = {}): ChatSummary => ({ id, title: id, cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1, ...extra });
const tab = (id: number, extra: Partial<TermInfo> = {}): TermInfo => ({ id, cwd: "C:\\work\\api", label: "api", shell: "pwsh", exited: false, code: null, ...extra });

let root: HTMLDivElement;
let backend: ReturnType<typeof fakeBackend>;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  backend = fakeBackend();
  t.setTermBackend(backend);
  app.chats.value = [chat("c1"), chat("c2", { cwd: "C:\\work\\web" })];
  app.activeId.value = "c1";
  app.page.value = "chat";
  t.terminals.value = [];
  t.activeTerm.value = null;
  t.terminalOpen.value = false;
  t.termSelection.value = false;
  mounted.length = 0;
  disposed.length = 0;
  selected = { text: "", cut: false };
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const click = (el: Element | null) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const key = (el: Element | null, k: string, init: KeyboardEventInit = {}) =>
  act(() => { (el as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });
const show = async () => { await act(() => { render(<TerminalPanel />, root); }); await flush(); };
const tabs = () => [...root.querySelectorAll<HTMLElement>("[role=tab]")];

describe("the panel", () => {
  it("shows nothing until a terminal is open", async () => {
    await show();
    expect(root.querySelector(".term-panel")).toBeNull();
  });

  it("lists the tabs with their knots: live, ended and failed, the one on screen selected", async () => {
    t.terminals.value = [tab(1), tab(2, { label: "web", cwd: "C:\\work\\web", exited: true, code: 0 }), tab(3, { label: "fix", exited: true, code: 2 })];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
    expect(root.querySelector(".term-panel")?.getAttribute("aria-label")).toBe("Terminal");
    expect(tabs().map((x) => x.textContent)).toEqual(["api", "web", "fix"]);
    expect(tabs().map((x) => x.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect([...root.querySelectorAll(".term-tab")].map((x) => x.className.split(" ")[1])).toEqual(["is-live", "is-ended", "is-failed"]);
    // The state is in words too, not only in the knot's colour.
    expect(tabs()[0].title).toBe("C:\\work\\api (pwsh)");
    expect(tabs()[2].title).toBe("C:\\work\\api (pwsh), ended with code 2");
    expect(mounted).toEqual([1]);
  });

  it("switches tabs by click and with the arrow keys; Delete closes one", async () => {
    t.terminals.value = [tab(1), tab(2, { label: "web" }), tab(3, { label: "fix" })];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
    await click(tabs()[1]);
    expect(t.activeTerm.value).toBe(2);
    await key(tabs()[1], "ArrowRight");
    expect(t.activeTerm.value).toBe(3);
    await key(tabs()[2], "ArrowRight");
    expect(t.activeTerm.value).toBe(1);
    await key(tabs()[0], "ArrowLeft");
    expect(t.activeTerm.value).toBe(3);
    await key(tabs()[2], "Delete");
    await flush();
    expect(backend.calls).toContainEqual(["close", 3]);
    expect(disposed).toEqual([3]);
    expect(tabs().map((x) => x.textContent)).toEqual(["api", "web"]);
  });

  it("closes a tab with its button, and the panel with the last one", async () => {
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
    await click(root.querySelector('[aria-label="Close terminal: api"]'));
    await flush();
    expect(backend.calls).toContainEqual(["close", 1]);
    expect(t.terminalOpen.value).toBe(false);
    expect(root.querySelector(".term-panel")).toBeNull();
  });

  it("opens a new terminal in the open chat's folder", async () => {
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    app.activeId.value = "c2";
    await show();
    await click(root.querySelector('[aria-label="New terminal"]'));
    await flush();
    expect(backend.calls[0]).toEqual(["open", "C:\\work\\web", "web"]);
    expect(tabs().map((x) => x.textContent)).toEqual(["api", "web"]);
    expect(t.activeTerm.value).toBe(t.terminals.value[1].id);
  });

  it("says when the shell ended and starts it again in its place", async () => {
    t.terminals.value = [tab(1, { exited: true, code: 2 })];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
    expect(root.querySelector(".term-ended")?.textContent).toContain("The shell ended with code 2");
    await click([...root.querySelectorAll(".term-ended button")].find((b) => b.textContent === "Start again")!);
    await flush();
    expect(backend.calls).toContainEqual(["open", "C:\\work\\api", "api"]);
    expect(backend.calls).toContainEqual(["close", 1]);
    expect(root.querySelector(".term-ended")).toBeNull();
  });

  it("hides with its button and gives the keys back to the message", async () => {
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
    const before = ui.focusComposer.value;
    await click(root.querySelector('[aria-label="Hide terminal"]'));
    expect(t.terminalOpen.value).toBe(false);
    expect(ui.focusComposer.value).toBe(before + 1);
    // The shell keeps running: nothing was closed.
    expect(backend.calls.filter((c) => c[0] === "close")).toEqual([]);
  });

  it("grows and shrinks from its edge with the keys, and the usual height on a double click", async () => {
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    t.setTerminalHeight(t.TERM_DEFAULT_PX);
    await show();
    const edge = root.querySelector('[role=separator][aria-label="Resize terminal"]')!;
    await key(edge, "ArrowUp");
    expect(t.terminalHeight.value).toBe(t.TERM_DEFAULT_PX + 16);
    await key(edge, "ArrowDown", { shiftKey: true });
    expect(t.terminalHeight.value).toBe(t.TERM_DEFAULT_PX + 16 - 64);
    await key(edge, "Home");
    expect(t.terminalHeight.value).toBe(t.TERM_MIN_PX);
    await act(() => { edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(t.terminalHeight.value).toBe(t.TERM_DEFAULT_PX);
    expect((root.querySelector(".term-panel") as HTMLElement).style.height).toBe(`${t.TERM_DEFAULT_PX}px`);
  });
});

describe("send selection to chat", () => {
  const ready = async () => {
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    await show();
  };

  it("is offered only while text is selected", async () => {
    await ready();
    expect(root.querySelector(".term-send")).toBeNull();
    await act(() => { t.termSelection.value = true; });
    expect(root.querySelector(".term-send")?.textContent).toBe("Send selection to chat");
  });

  it("puts the selection into the open chat's message as a block, nothing is sent", async () => {
    await ready();
    selected = { text: "error TS2322: nope   \n  at x.ts:4\n", cut: false };
    await act(() => { t.termSelection.value = true; });
    await click(root.querySelector(".term-send"));
    expect(ui.draftOf("c1").text).toBe("```\nerror TS2322: nope   \n  at x.ts:4\n```\n");
    // Nothing went to the agent: the shell got no write and no chat a message.
    expect(backend.calls.filter((c) => c[0] === "write")).toEqual([]);
    ui.keepDraft("c1", "", []);
  });

  it("says when a long selection was cut", async () => {
    await ready();
    selected = { text: "x".repeat(10), cut: true };
    await act(() => { t.termSelection.value = true; });
    await click(root.querySelector(".term-send"));
    expect(ui.statusNote.value).toBe("Only the first 20,000 characters went to the chat");
    ui.keepDraft("c1", "", []);
  });

  it("lands at the caret of a composer on screen, on lines of its own", async () => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    await act(() => { render(<Composer cwd="C:\\work\\api" chatId="c1" />, box); });
    const field = box.querySelector("textarea")!;
    await act(() => { field.value = "Why does this fail?"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { ui.insertIntoComposer("c1", "```\nboom\n```"); });
    expect(field.value).toBe("Why does this fail?\n\n```\nboom\n```\n");
    render(null, box);
    box.remove();
    ui.keepDraft("c1", "", []);
  });
});

describe("a block in a message", () => {
  it("sits on lines of its own wherever the caret is", () => {
    expect(ui.withBlock("", 0, 0, "B")).toEqual({ text: "B\n", caret: 2 });
    expect(ui.withBlock("ask", 3, 3, "B")).toEqual({ text: "ask\n\nB\n", caret: 7 });
    expect(ui.withBlock("ask\n", 4, 4, "B")).toEqual({ text: "ask\n\nB\n", caret: 7 });
    expect(ui.withBlock("ask  ", 5, 5, "B")).toEqual({ text: "ask\n\nB\n", caret: 7 });
    expect(ui.withBlock("ab", 1, 1, "B")).toEqual({ text: "a\n\nB\n\nb", caret: 5 });
    expect(ui.withBlock("a XX b", 2, 4, "B").text).toBe("a\n\nB\n\nb");
  });
});

describe("the header's terminal button", () => {
  it("opens this chat's terminal, shows it again, and hides it", async () => {
    await act(() => { render(<><TerminalButton chatId="c2" /><TerminalPanel /></>, root); });
    const button = () => root.querySelector<HTMLElement>(".term-toggle")!;
    expect(button().getAttribute("aria-label")).toBe("Terminal in this folder");
    await click(button());
    await flush();
    expect(backend.calls).toEqual([["open", "C:\\work\\web", "web"]]);
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().getAttribute("aria-label")).toBe("Hide terminal");
    await click(button());
    expect(t.terminalOpen.value).toBe(false);
    await click(button());
    // The same shell again, not a new one.
    expect(backend.calls.filter((c) => c[0] === "open")).toHaveLength(1);
    expect(t.terminalOpen.value).toBe(true);
  });
});

describe("keys", () => {
  const ev = (k: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: k, ctrlKey: true, ...init });

  it("Ctrl+J and Ctrl+` (the key left of 1, whatever it prints) are the terminal; Cmd on a Mac", () => {
    expect(keys.shortcutOf(ev("j"), false)).toBe("terminal");
    expect(keys.shortcutOf(ev("^", { code: "Backquote" }), false)).toBe("terminal");
    expect(keys.shortcutOf(ev("j", { shiftKey: true }), false)).toBeNull();
    expect(keys.shortcutOf(new KeyboardEvent("keydown", { key: "j", metaKey: true }), true)).toBe("terminal");
    expect(keys.shortcutOf(ev("j"), true)).toBeNull();
  });

  it("in the shell, Ctrl+K, Ctrl+B and Escape stay the shell's; Ctrl+J still hides the panel", async () => {
    const stop = keys.installShortcuts();
    const panel = document.createElement("div");
    panel.className = "term-panel";
    panel.innerHTML = '<div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div>';
    document.body.appendChild(panel);
    const area = panel.querySelector("textarea")!;
    ui.paletteOpen.value = false;
    ui.sidebarOpen.value = true;
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(ui.paletteOpen.value).toBe(false);
    expect(ui.sidebarOpen.value).toBe(true);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    expect(keys.escapeApplies(Object.defineProperty(esc, "target", { value: area }))).toBe(false);
    t.terminals.value = [tab(1)];
    t.activeTerm.value = 1;
    t.terminalOpen.value = true;
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(t.terminalOpen.value).toBe(false);
    panel.remove();
    stop();
  });

  it("copy and paste in the terminal: Ctrl+Shift+C, Ctrl+C only with a selection, the browser's paste", () => {
    const k = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, ...init });
    expect(view.termKey(k("c", { ctrlKey: true, shiftKey: true }), false, false)).toBe("copy");
    expect(view.termKey(k("c", { ctrlKey: true }), true, false)).toBe("copy");
    // Without a selection Ctrl+C is the shell's interrupt.
    expect(view.termKey(k("c", { ctrlKey: true }), false, false)).toBe("term");
    expect(view.termKey(k("v", { ctrlKey: true }), false, false)).toBe("paste");
    expect(view.termKey(k("v", { ctrlKey: true, shiftKey: true }), false, false)).toBe("paste");
    expect(view.termKey(k("j", { ctrlKey: true }), false, false)).toBe("app");
    expect(view.termKey(k("k", { ctrlKey: true }), false, false)).toBe("term");
    expect(view.termKey(k("c", { metaKey: true }), false, true)).toBe("copy");
    expect(view.termKey(k("c", { ctrlKey: true }), true, true)).toBe("term");
    expect(view.termKey(new KeyboardEvent("keyup", { key: "j", ctrlKey: true }), false, false)).toBe("term");
  });
});

describe("colours", () => {
  const dark: Record<string, string> = {
    "--bg": "#0D1015", "--panel": "#1C1E24", "--text": "#D3D5DA", "--text-bright": "#ECEDEF", "--text-muted": "#A2A7B0", "--text-dim": "#7E848E",
    "--text-faint": "#5A606A", "--blue": "#5FA8FF", "--blue-soft": "#A3CBFF", "--blue-dim": "#1C3557", "--green": "#8CD39B", "--red": "#EE7D7D",
    "--brass": "#E0B868", "--rose": "#EE98AE", "--code": "#C9B6E8", "--border": "#2A2E36", "--fg-rgb": "236 237 239",
  };
  const light: Record<string, string> = { ...dark, "--bg": "#FBFAF8", "--text-bright": "#15171C", "--text-muted": "#50555E", "--text-dim": "#666B74", "--fg-rgb": "21 23 28" };

  it("come from the theme's tokens, so every theme and your own reach the terminal", () => {
    const th = view.termTheme((n) => ` ${dark[n] ?? ""} `);
    expect(th).toMatchObject({
      background: "#0D1015", foreground: "#D3D5DA", cursor: "#5FA8FF", selectionBackground: "#1C3557",
      red: "#EE7D7D", green: "#8CD39B", yellow: "#E0B868", blue: "#5FA8FF", magenta: "#C9B6E8", black: "#1C1E24", brightWhite: "#ECEDEF",
    });
    expect(th.scrollbarSliderBackground).toBe("rgba(236, 237, 239, 0.14)");
  });

  it("on a light ground, black is the darkest ink so it stays readable", () => {
    const th = view.termTheme((n) => light[n] ?? "");
    expect(th.black).toBe("#15171C");
    expect(th.white).toBe("#666B74");
    expect(view.isLightColor("#FBFAF8")).toBe(true);
    expect(view.isLightColor("#0D1015")).toBe(false);
    expect(view.isLightColor("#fff")).toBe(true);
    expect(view.isLightColor("not a colour")).toBe(false);
  });
});

describe("the agent has no way in", () => {
  const sources = import.meta.glob(["./Terminal.tsx", "./termView.ts", "../state/terminal.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

  it("nothing of the terminal talks to the agent", () => {
    expect(Object.keys(sources)).toHaveLength(3);
    for (const [file, text] of Object.entries(sources)) {
      expect(text, file).not.toMatch(/agentClient|\.request\(|from "\.\.\/acp\/client"|session\/prompt|\bsend\(/);
    }
  });
});
