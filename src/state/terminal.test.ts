// @vitest-environment jsdom
// The terminal panel's state: where a terminal starts (the chat's folder, its worktree, home), the
// tabs, the height, and a reload of the page, after which the shells (which live in the app, not
// the page) are all still there and the panel comes back as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary } from "../acp/types";
import type { Backlog, TermBackend, TermInfo } from "./terminal";

const app = await import("./app");
const ui = await import("./ui");
const t = await import("./terminal");

/** A backend that remembers what it was asked; shells are just records. */
function fakeBackend(start: TermInfo[] = []) {
  let next = 100;
  const live = new Map<number, TermInfo>(start.map((x) => [x.id, x]));
  const out = new Map<number, Backlog>();
  const data: Array<(id: number, seq: number, d: string) => void> = [];
  const exits: Array<(id: number, code: number | null) => void> = [];
  const calls: Array<[string, ...unknown[]]> = [];
  const b: TermBackend & { calls: typeof calls; emit: (id: number, seq: number, d: string) => void; exit: (id: number, code: number | null) => void; home: string } = {
    home: "C:\\Users\\me",
    calls,
    ready: Promise.resolve(),
    async open(cwd, label, cols, rows) {
      calls.push(["open", cwd, label, cols, rows]);
      // A folder that is gone: the shell starts at home (src-tauri/src/terminal.rs start_dir).
      const dir = cwd && !cwd.includes("gone") ? cwd : b.home;
      const info: TermInfo = { id: ++next, cwd: dir, label, shell: "pwsh", exited: false, code: null };
      live.set(info.id, info);
      return info;
    },
    async write(id, d) { calls.push(["write", id, d]); },
    async resize(id, c, r) { calls.push(["resize", id, c, r]); },
    async close(id) { calls.push(["close", id]); live.delete(id); },
    async list() { calls.push(["list"]); return [...live.values()]; },
    async attach(id) { return out.get(id) ?? { seq: 0, text: "" }; },
    onData(cb) { data.push(cb); },
    onExit(cb) { exits.push(cb); },
    emit: (id, seq, d) => { for (const cb of data) cb(id, seq, d); },
    exit: (id, code) => { for (const cb of exits) cb(id, code); },
  };
  return b;
}

const chat = (id: string, extra: Partial<ChatSummary> = {}): ChatSummary => ({ id, title: id, cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1, ...extra });

beforeEach(() => {
  app.chats.value = [
    chat("c1"),
    chat("c2", { cwd: "C:\\work\\api-wt\\fix", worktree: { branch: "localcode/fix-login", base: "main", project: "C:\\work\\api" } }),
    chat("q1", { kind: "chat", cwd: "" }),
    chat("gone", { cwd: "C:\\work\\gone" }),
  ];
  app.activeId.value = "c1";
  t.terminals.value = [];
  t.activeTerm.value = null;
  t.terminalOpen.value = false;
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe("where a terminal starts", () => {
  it("opens in the open chat's folder, named after it, and shows the panel", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    const info = await t.newTerminal();
    expect(b.calls[0]).toEqual(["open", "C:\\work\\api", "api", 80, 24]);
    expect(info?.cwd).toBe("C:\\work\\api");
    expect(t.terminals.value.map((x) => x.label)).toEqual(["api"]);
    expect(t.activeTerm.value).toBe(info!.id);
    expect(t.terminalOpen.value).toBe(true);
  });

  it("opens in a chat's worktree, named by its branch", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    await t.newTerminal("c2");
    expect(b.calls[0]).toEqual(["open", "C:\\work\\api-wt\\fix", "localcode/fix-login", 80, 24]);
  });

  it("opens at home for a quick chat, which has no folder, and with no chat at all", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    await t.newTerminal("q1");
    await t.newTerminal(null);
    expect(b.calls.filter((c) => c[0] === "open").map((c) => [c[1], c[2]])).toEqual([[null, "Home"], [null, "Home"]]);
  });

  it("says so when the chat's folder is gone and the shell started at home", async () => {
    t.setTermBackend(fakeBackend());
    await t.newTerminal("gone");
    expect(ui.statusNote.value).toBe("That folder is gone, so the terminal opened in your home folder");
  });

  it("explains a refusal (too many terminals) instead of failing quietly", async () => {
    const b = fakeBackend();
    b.open = async () => { throw "You have 10 terminals open. Close one to open another."; };
    t.setTermBackend(b);
    expect(await t.newTerminal()).toBeNull();
    expect(ui.statusNote.value).toBe("You have 10 terminals open. Close one to open another.");
    expect(t.terminalOpen.value).toBe(false);
  });

  it("without the app there is no terminal, and it says why", async () => {
    t.setTermBackend(null);
    expect(t.terminalAvailable()).toBe(false);
    expect(await t.newTerminal()).toBeNull();
    expect(ui.statusNote.value).toBe("The terminal needs the LocalCode app.");
  });
});

describe("tabs", () => {
  it("Ctrl+J opens a first terminal, then hides and shows the panel without new shells", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    t.toggleTerminal();
    await vi.waitFor(() => expect(t.terminalOpen.value).toBe(true));
    t.toggleTerminal();
    expect(t.terminalOpen.value).toBe(false);
    t.toggleTerminal();
    expect(t.terminalOpen.value).toBe(true);
    expect(b.calls.filter((c) => c[0] === "open")).toHaveLength(1);
  });

  it("closing a tab ends its shell, shows the next and hides the panel after the last", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    const a = (await t.newTerminal())!;
    const c = (await t.newTerminal("c2"))!;
    expect(t.activeTerm.value).toBe(c.id);
    await t.closeTerminal(c.id);
    expect(b.calls).toContainEqual(["close", c.id]);
    expect(t.activeTerm.value).toBe(a.id);
    expect(t.terminalOpen.value).toBe(true);
    await t.closeTerminal(a.id);
    expect(t.terminals.value).toEqual([]);
    expect(t.activeTerm.value).toBeNull();
    expect(t.terminalOpen.value).toBe(false);
  });

  it("marks a tab whose shell ended, with its code, and starts it again in the same place", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    const one = (await t.newTerminal())!;
    const two = (await t.newTerminal("c2"))!;
    b.exit(one.id, 2);
    expect(t.terminals.value.find((x) => x.id === one.id)).toMatchObject({ exited: true, code: 2 });
    await t.restartTerminal(one.id);
    expect(t.terminals.value.map((x) => x.label)).toEqual(["api", "localcode/fix-login"]);
    expect(t.terminals.value[0].exited).toBe(false);
    expect(t.terminals.value[0].id).not.toBe(one.id);
    expect(b.calls).toContainEqual(["close", one.id]);
    expect(t.terminals.value[1].id).toBe(two.id);
  });

  it("hands output to whoever draws it, and writes and resizes the right shell", async () => {
    const b = fakeBackend();
    t.setTermBackend(b);
    const seen: unknown[] = [];
    const stop = t.onTermData((...a) => seen.push(a));
    b.emit(7, 1, "hello");
    stop();
    b.emit(7, 2, "not heard");
    expect(seen).toEqual([[7, 1, "hello"]]);
    await t.termWrite(7, "ls\r");
    await t.termResize(7, 100, 30);
    expect(b.calls).toContainEqual(["write", 7, "ls\r"]);
    expect(b.calls).toContainEqual(["resize", 7, 100, 30]);
  });
});

describe("height", () => {
  it("stays between the smallest panel and leaving the chat its room, and is remembered", () => {
    expect(t.clampTermHeight(10, 900)).toBe(t.TERM_MIN_PX);
    expect(t.clampTermHeight(5000, 900)).toBe(900 - t.CHAT_MIN_PX);
    expect(t.clampTermHeight(Number.NaN, 900)).toBe(t.TERM_DEFAULT_PX);
    t.setTerminalHeight(300);
    expect(localStorage.getItem("localcode.terminalHeight")).toBe("300");
    t.setTerminalHeight(t.TERM_DEFAULT_PX);
    expect(localStorage.getItem("localcode.terminalHeight")).toBeNull();
    t.setTerminalHeight(320, false);
    expect(t.terminalHeight.value).toBe(320);
    expect(localStorage.getItem("localcode.terminalHeight")).toBeNull();
  });
});

describe("a reload of the page", () => {
  const running: TermInfo[] = [
    { id: 4, cwd: "C:\\work\\api", label: "api", shell: "pwsh", exited: false, code: null },
    { id: 9, cwd: "C:\\work\\api-wt\\fix", label: "localcode/fix-login", shell: "pwsh", exited: true, code: 1 },
  ];

  it("finds every shell still running, and the panel open on the tab it showed", async () => {
    sessionStorage.setItem("localcode.terminal", JSON.stringify({ open: true, active: 9 }));
    const b = fakeBackend(running);
    t.setTermBackend(b);
    const stop = t.installTerminal();
    await vi.waitFor(() => expect(t.terminals.value).toHaveLength(2));
    expect(t.terminals.value).toEqual(running);
    expect(t.activeTerm.value).toBe(9);
    expect(t.terminalOpen.value).toBe(true);
    // No shell was started again or ended: they are the same ones.
    expect(b.calls.filter((c) => c[0] === "open" || c[0] === "close")).toEqual([]);
    // What the page shows from now on is kept for the next reload.
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem("localcode.terminal")!)).toEqual({ open: true, active: 9 }));
    t.terminalOpen.value = false;
    expect(JSON.parse(sessionStorage.getItem("localcode.terminal")!)).toEqual({ open: false, active: 9 });
    stop();
  });

  it("keeps a hidden panel hidden, with its tabs ready", async () => {
    sessionStorage.setItem("localcode.terminal", JSON.stringify({ open: false, active: 4 }));
    t.setTermBackend(fakeBackend(running));
    const stop = t.installTerminal();
    await vi.waitFor(() => expect(t.terminals.value).toHaveLength(2));
    expect(t.terminalOpen.value).toBe(false);
    expect(t.activeTerm.value).toBe(4);
    stop();
  });

  it("a new start of the app (nothing in sessionStorage, no shells) starts with no panel", async () => {
    t.setTermBackend(fakeBackend());
    const stop = t.installTerminal();
    await vi.waitFor(() => expect(sessionStorage.getItem("localcode.terminal")).not.toBeNull());
    expect(t.terminals.value).toEqual([]);
    expect(t.terminalOpen.value).toBe(false);
    stop();
  });

  it("a tab that is gone falls back to the first, and junk in sessionStorage is ignored", async () => {
    sessionStorage.setItem("localcode.terminal", JSON.stringify({ open: true, active: 77 }));
    t.setTermBackend(fakeBackend(running));
    let stop = t.installTerminal();
    await vi.waitFor(() => expect(t.terminals.value).toHaveLength(2));
    expect(t.activeTerm.value).toBe(4);
    stop();
    t.terminals.value = [];
    t.activeTerm.value = null;
    t.terminalOpen.value = false;
    sessionStorage.setItem("localcode.terminal", "{not json");
    stop = t.installTerminal();
    await vi.waitFor(() => expect(t.terminals.value).toHaveLength(2));
    expect(t.terminalOpen.value).toBe(false);
    stop();
  });
});
