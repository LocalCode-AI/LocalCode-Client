// @vitest-environment jsdom
// The drawn terminal after a reload: everything the shell printed so far comes first (the app kept
// it), then what arrived meanwhile, in order and never twice. Also: typing goes to the right shell,
// copy goes to the clipboard, and a theme change recolours the terminal. xterm.js is faked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backlog, TermBackend } from "../state/terminal";

const made: FakeTerm[] = [];
class FakeTerm {
  written: string[] = [];
  options: Record<string, unknown>;
  keys: ((e: KeyboardEvent) => boolean) | null = null;
  dataCb: ((d: string) => void) | null = null;
  selection = "";
  constructor(opts: Record<string, unknown>) { this.options = { ...opts }; made.push(this); }
  loadAddon() {}
  open(host: HTMLElement) { host.appendChild(Object.assign(document.createElement("div"), { className: "xterm" })); }
  write(d: string, done?: () => void) {
    this.written.push(d);
    // Like xterm.js: a question for the cursor position in the output is answered as typed input.
    if (d.includes("[6n")) this.dataCb?.("[1;1R");
    done?.();
  }
  attachCustomKeyEventHandler(h: (e: KeyboardEvent) => boolean) { this.keys = h; }
  onData(cb: (d: string) => void) { this.dataCb = cb; }
  onResize() {}
  onSelectionChange() {}
  hasSelection() { return !!this.selection; }
  getSelection() { return this.selection; }
  clearSelection() { this.selection = ""; }
  focus() {}
  dispose() {}
}
vi.mock("@xterm/xterm", () => ({ Terminal: FakeTerm }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const t = await import("../state/terminal");
const view = await import("./termView");

let backlog: Backlog = { seq: 0, text: "" };
let attachGate: Promise<void> = Promise.resolve();
const writes: Array<[number, string]> = [];
let emit: (id: number, seq: number, d: string) => void = () => {};
const backend: TermBackend = {
  ready: Promise.resolve(),
  open: async () => { throw new Error("not here"); },
  write: async (id, d) => { writes.push([id, d]); },
  resize: async () => {},
  close: async () => {},
  list: async () => [],
  attach: async () => { await attachGate; return backlog; },
  onData: (cb) => { emit = cb; },
  onExit: () => {},
};
t.setTermBackend(backend);

beforeEach(() => {
  writes.length = 0;
  for (const id of view.viewIds()) view.disposeView(id);
  made.length = 0;
  document.documentElement.removeAttribute("data-theme");
});

describe("drawing a terminal that was already running", () => {
  it("draws what was kept first, then only what is newer, in order", async () => {
    backlog = { seq: 3, text: "one two three " };
    let open!: () => void;
    attachGate = new Promise((r) => { open = r; });
    const pending = view.viewFor(5);
    await vi.waitFor(() => expect(made).toHaveLength(1));
    // Output that came while the kept text was on its way: 3 is in it already, 4 and 5 are not.
    emit(5, 3, "three ");
    emit(5, 4, "four ");
    emit(5, 5, "five ");
    open();
    await pending;
    emit(5, 5, "five again ");
    emit(5, 6, "six");
    emit(9, 7, "another shell's");
    expect(made[0].written.join("")).toBe("one two three four five six");
  });

  it("does not answer the questions in old output again (they were answered when they came)", async () => {
    backlog = { seq: 2, text: "[6nPS C:\> " };
    attachGate = Promise.resolve();
    await view.viewFor(11);
    expect(writes).toEqual([]);
    // A question that comes now is answered.
    emit(11, 3, "[6n");
    await Promise.resolve();
    expect(writes).toEqual([[11, "[1;1R"]]);
  });

  it("types into its own shell", async () => {
    backlog = { seq: 0, text: "" };
    attachGate = Promise.resolve();
    await view.viewFor(6);
    made[0].dataCb!("ls\r");
    await Promise.resolve();
    expect(writes).toEqual([[6, "ls\r"]]);
  });

  it("copies the selection with Ctrl+Shift+C and lets the browser paste", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => { copied.push(s); } }, configurable: true });
    await view.viewFor(7);
    const term = made[0];
    term.selection = "npm test";
    expect(term.keys!(new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(copied).toEqual(["npm test"]);
    // Paste and the panel's own key are not the shell's: the browser and the window take them.
    expect(term.keys!(new KeyboardEvent("keydown", { key: "v", ctrlKey: true }))).toBe(false);
    expect(term.keys!(new KeyboardEvent("keydown", { key: "j", ctrlKey: true }))).toBe(false);
    expect(term.keys!(new KeyboardEvent("keydown", { key: "r", ctrlKey: true }))).toBe(true);
  });

  it("takes new colours when the theme changes", async () => {
    await view.viewFor(8);
    const term = made[0];
    const before = term.options.theme;
    document.documentElement.setAttribute("data-theme", "light");
    await vi.waitFor(() => expect(term.options.theme).not.toBe(before));
  });

  it("a closed tab's terminal goes away with it", async () => {
    await view.viewFor(10);
    expect(view.viewIds()).toContain(10);
    view.disposeView(10);
    expect(view.viewIds()).not.toContain(10);
    emit(10, 1, "late output");
    expect(made[0].written).toEqual([]);
  });
});
