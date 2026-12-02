// @vitest-environment jsdom
// The Usage page: figures, columns per day, ranked bars, a table for each chart, the empty state,
// the range in one row above, and what the agent is asked (only the range and the zone).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageReport } from "../acp/types";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const asked: any[] = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined || msg.method === undefined) return;
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: e }));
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

const days = (n: number, out: (i: number) => number, inn: (i: number) => number | null) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 2 - (n - 1 - i)));
    return { day: d.toISOString().slice(0, 10), turns: out(i) ? 2 : 0, tokensOut: out(i), tokensIn: inn(i) };
  });

function report(range: UsageReport["range"], extra: Partial<UsageReport> = {}): UsageReport {
  const n = range === "today" ? 1 : range === "7d" ? 7 : 30;
  return {
    range, timeZone: "Europe/Berlin",
    days: days(n, (i) => (i % 2 ? 0 : 1000 * (i + 1)), (i) => (i % 2 ? null : 20_000 * (i + 1))),
    totals: { turns: 12, tokensOut: 48_200, tokensIn: 1_234_567 },
    turnTime: { medianMs: 48_000, longestMs: 372_000, totalMs: 11_520_000 },
    models: [
      { model: "qwen3:8b", turns: 9, tokensOut: 40_000, medianTokensPerSec: 42 },
      { model: "<b>bold</b>", turns: 1, tokensOut: 200, medianTokensPerSec: 80 },
      { model: null, turns: 2, tokensOut: 8000, medianTokensPerSec: 18 },
    ],
    tools: [
      { tool: "edit_file", kind: "edit", calls: 30, failed: 2 },
      { tool: "write_file", kind: "edit", calls: 18, failed: 0 },
      { tool: "read_file", kind: "read", calls: 22, failed: 0 },
    ],
    kinds: [{ kind: "edit", calls: 48, failed: 2 }, { kind: "read", calls: 22, failed: 0 }],
    files: { files: 14, added: 412, removed: 88 },
    chats: { code: 5, chat: 2, terminal: 0 },
    agents: [{ agent: "claude", name: "Claude Code", chats: 2 }],
    undated: 3,
    generatedAt: Date.now(),
    ...extra,
  };
}

let next: (p: any) => UsageReport | Promise<UsageReport> = (p) => report(p.range);
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c_a", title: "Alpha", cwd: "/work/repo", mode: "build", kind: "code", updatedAt: Date.now() }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3", models: ["qwen3"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [],
  "session/load": () => ({}),
  "_localcode/usage": (p: any) => { asked.push(p); return next(p); },
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const us = await import("../state/usage");
const tour = await import("../state/tour");
const { App } = await import("../App");

let root: HTMLDivElement;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
  await app.start();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  ui.sidebarOpen.value = true;
  asked.length = 0;
  next = (p) => report(p.range);
  us.usageReport.value = null;
  us.usageError.value = null;
  us.usageRange.value = "7d";
  await app.openChat("c_a");
  // The first start's tour would take the focus.
  tour.tourWanted.value = false;
  tour.tourOpen.value = false;
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.page.value = "chat";
});

const mount = () => act(() => { render(<App />, root); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
const click = (el: Element | null) => act(() => { (el as HTMLElement).click(); });

describe("the usage page", () => {
  it("opens from Settings and asks for the range in this computer's zone", async () => {
    await mount();
    // Looked at now and then, so it lives in Settings (Desktop, Help), as other apps keep it.
    await act(() => { app.page.value = "settings"; });
    await settle();
    const row = [...document.querySelectorAll<HTMLElement>('[data-setting="usage"]')][0];
    await click(row.querySelector("button"));
    await settle();
    expect(app.page.value).toBe("usage");
    expect($(".chat-head h1")!.textContent).toBe("Usage");
    expect(asked.at(-1)).toEqual({ range: "7d", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  });

  it("shows the figures, two column charts on their own axes, ranked bars and the chats", async () => {
    us.openUsage();
    await mount();
    await settle();
    const figures = $$(".us-figure").map((f) => [f.querySelector(".us-figure-label")!.textContent, f.querySelector(".us-figure-value")!.textContent, f.querySelector(".us-figure-sub")?.textContent]);
    expect(figures).toEqual([
      ["Turns", "12", "3h 12m working"],
      ["Tokens out", "48k", "written by the model"],
      ["Tokens in", "1.2M", "read by the model"],
      ["Median turn", "48s", "longest 6m 12s"],
      ["Files changed", "14", "+412 -88 lines"],
    ]);
    const charts = $$(".us-chart");
    expect(charts.map((c) => c.querySelector(".us-chart-label")!.textContent)).toEqual(["Written by the model", "Read by the model"]);
    // Each chart its own clean top; seven slots, a column only where there is a value, today in blue.
    expect([...charts[0].querySelectorAll(".us-tick")].map((t) => t.textContent)).toEqual(["10k", "5k", "0"]);
    expect([...charts[1].querySelectorAll(".us-tick")].map((t) => t.textContent)).toEqual(["200k", "100k", "0"]);
    expect(charts[0].querySelectorAll(".us-col")).toHaveLength(7);
    expect(charts[0].querySelectorAll(".us-bar")).toHaveLength(4);
    const today = charts[0].querySelector<HTMLElement>(".us-col.is-today")!;
    expect(today.querySelector<HTMLElement>(".us-bar")!.style.height).toBe("70%");
    expect(today.getAttribute("aria-label")).toBe("Wed 2 Dec: 7,000 tokens out, 2 turns");
    // The day labels sit under the lower chart only.
    expect(charts[0].querySelector(".us-axis")).toBeNull();
    expect([...charts[1].querySelectorAll(".us-axis > span")].map((s) => s.textContent)).toEqual(["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"]);
    // Speed: fastest first, names as text, the unrecorded ones named so.
    const speed = $$("#us-speed ~ * .us-row, section[aria-labelledby='us-speed'] .us-row").map((r) => [r.querySelector(".us-row-label")!.textContent, r.querySelector(".us-row-value")!.textContent]);
    expect(speed).toEqual([["<b>bold</b>", "80 tok/s"], ["qwen3:8b", "42 tok/s"], ["not recorded", "18 tok/s"]]);
    expect($("section[aria-labelledby='us-speed'] b")).toBeNull();
    const tools = $$("section[aria-labelledby='us-tools'] .us-row").map((r) => [r.querySelector(".us-row-label")!.textContent, r.querySelector(".us-row-value")!.textContent, r.querySelector(".us-row-detail")!.textContent]);
    expect(tools).toEqual([["Edit", "48", "edit_file, write_file"], ["Read", "22", "read_file"]]);
    expect($("section[aria-labelledby='us-tools'] .us-card-note")!.textContent).toBe("2 failed");
    expect($$(".us-chat").map((c) => c.textContent)).toEqual(["Code5", "Chat2", "Claude Code2"]);
    expect($$(".us-notes li").map((n) => n.textContent)).toEqual([
      "Counted on this computer from your saved chats and sessions. Nothing leaves it.",
      "3 earlier turns are dated by their chat's last change.",
      "Turns from before LocalCode recorded the model show as not recorded.",
      "Chats with other agents count their own tokens; they are not in these numbers.",
    ]);
    expect(root.textContent).not.toMatch(/[–—]/);
  });

  it("shows a day's numbers on hover and on focus, and moves the focus with the arrow keys", async () => {
    us.openUsage();
    await mount();
    await settle();
    const cols = [...$$(".us-chart")[0].querySelectorAll<HTMLButtonElement>(".us-col")];
    // One stop in the tab order: today's column.
    expect(cols.map((c) => c.tabIndex)).toEqual([-1, -1, -1, -1, -1, -1, 0]);
    await act(() => { cols[2].dispatchEvent(new Event("pointerenter")); });
    expect($(".us-tip")!.textContent).toBe("3k tokens outSat 28 Nov, 2 turns");
    await act(() => { cols[6].focus(); });
    await act(() => { cols[6].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(document.activeElement).toBe(cols[5]);
    expect(cols[5].tabIndex).toBe(0);
    expect($(".us-tip")!.textContent).toContain("Tue 1 Dec, 0 turns");
  });

  it("has a table for every chart", async () => {
    us.openUsage();
    await mount();
    await settle();
    const days = $("section[aria-labelledby='us-days']")!;
    await click(days.querySelector(".us-view"));
    const rows = [...days.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(rows).toHaveLength(7);
    expect(rows[6]).toEqual(["Wed 2 Dec", "2", "7,000", "140,000"]);
    expect(rows[5]).toEqual(["Tue 1 Dec", "0", "0", ""]);
    expect(days.querySelector(".us-view")!.textContent).toBe("Chart");
    const tools = $("section[aria-labelledby='us-tools']")!;
    await click(tools.querySelector(".us-view"));
    expect([...tools.querySelectorAll("tbody tr")].map((tr) => tr.textContent)).toEqual(["edit_fileEdit302", "write_fileEdit18", "read_fileRead22"]);
  });

  it("changes the range in the row above, keeping the old numbers until the new ones come", async () => {
    us.openUsage();
    await mount();
    await settle();
    let release!: () => void;
    next = (p) => new Promise((r) => { release = () => r(report(p.range)); });
    const month = $$<HTMLButtonElement>(".us-filters .segment").find((b) => b.textContent === "30 days")!;
    await click(month);
    expect(asked.at(-1).range).toBe("30d");
    expect($(".us-page")!.classList.contains("is-loading")).toBe(true);
    expect($$(".us-chart")[0].querySelectorAll(".us-col")).toHaveLength(7);
    await act(async () => { release(); });
    await settle();
    expect($(".us-page")!.classList.contains("is-loading")).toBe(false);
    const axis = [...$$(".us-chart")[1].querySelectorAll(".us-axis > span")].map((s) => s.textContent).filter(Boolean);
    // A month: a date every 7th day back from today.
    expect(axis).toEqual(["4 Nov", "11 Nov", "18 Nov", "25 Nov", "2 Dec"]);
    expect(sessionStorage.getItem("localcode.usageRange")).toBe("30d");
  });

  it("leaves out what was never counted: no tokens in, no per-day chart for today", async () => {
    next = (p) => report(p.range, {
      totals: { turns: 1, tokensOut: 10, tokensIn: null },
      days: days(p.range === "today" ? 1 : 7, () => 10, () => null),
      turnTime: null,
    });
    us.openUsage();
    await mount();
    await settle();
    expect($$(".us-figure-label").map((l) => l.textContent)).toEqual(["Turns", "Tokens out", "Files changed"]);
    expect($$(".us-chart")).toHaveLength(1);
    expect($$(".us-chart")[0].querySelector(".us-axis")).not.toBeNull();
    expect($(".us-notes")!.textContent).toContain("The model server did not report how many prompt tokens it read.");
    await click($$<HTMLButtonElement>(".us-filters .segment").find((b) => b.textContent === "Today")!);
    await settle();
    expect($("section[aria-labelledby='us-days']")).toBeNull();
  });

  it("says so when nothing was counted, and offers the longer range", async () => {
    next = (p) => report(p.range, {
      totals: { turns: 0, tokensOut: 0, tokensIn: null }, days: days(7, () => 0, () => null), turnTime: null,
      models: [], tools: [], kinds: [], files: { files: 0, added: 0, removed: 0 }, chats: { code: 0, chat: 0, terminal: 0 }, agents: [], undated: 0,
    });
    us.openUsage();
    await mount();
    await settle();
    expect($(".us-empty .empty-line")!.textContent).toBe("Nothing counted in this time yet. Numbers show here once a chat has run.");
    await click($(".us-empty .example"));
    expect(asked.at(-1).range).toBe("30d");
  });

  it("tells an older agent apart from other errors", async () => {
    const h = handlers["_localcode/usage"];
    delete handlers["_localcode/usage"];
    try {
      us.openUsage();
      await mount();
      await settle();
      expect($(".us-empty .empty-line")!.textContent).toBe("This agent version cannot count usage. Update LocalCode.");
    } finally {
      handlers["_localcode/usage"] = h;
    }
    next = () => { throw { code: -32602, message: "timeZone must be an IANA zone name" }; };
    await act(async () => { await us.loadUsage(); });
    expect(us.usageError.value).toBe("timeZone must be an IANA zone name");
  });

  it("counts again when a turn ends while it is open, and closes back to the chat", async () => {
    us.openUsage();
    await mount();
    await settle();
    const n = asked.length;
    await act(async () => { lineCb(JSON.stringify({ jsonrpc: "2.0", method: "_localcode/turn", params: { sessionId: "c_a", state: "end" } })); });
    await settle();
    expect(asked.length).toBe(n + 1);
    await click($(".chat-head-tools .icon-button[aria-label='Close usage']"));
    expect(app.page.value).toBe("chat");
  });
});

describe("numbers for the charts", () => {
  it("rounds an axis to a clean top", () => {
    expect(us.niceMax(0)).toBe(1);
    expect(us.niceMax(7)).toBe(10);
    expect(us.niceMax(12)).toBe(20);
    expect(us.niceMax(140_000)).toBe(200_000);
    expect(us.niceMax(4100)).toBe(5000);
    expect(us.niceMax(1000)).toBe(1000);
  });

  it("writes numbers and times briefly", () => {
    expect(us.compact(950)).toBe("950");
    expect(us.compact(1234)).toBe("1.2k");
    expect(us.compact(1_234_567)).toBe("1.2M");
    expect(us.duration(48_000)).toBe("48s");
    expect(us.duration(372_000)).toBe("6m 12s");
    expect(us.speed(8.25)).toBe("8.3 tok/s");
    expect(us.dayLabel("2026-11-26")).toBe("Thu 26 Nov");
  });
});
