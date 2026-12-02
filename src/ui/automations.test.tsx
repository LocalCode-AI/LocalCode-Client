// @vitest-environment jsdom
// The Automations page: each automation with its knot, schedule, next and last run, Run now and its
// switch; the editor in place; the run's chat a click away; and the empty page's starting points.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

const now = Date.now();
const view = (over: object = {}) => ({
  id: "a_000000000001", name: "Morning review", cwd: "/work/repo", prompt: "/review", schedule: { kind: "weekdays", time: "08:30" },
  mode: "plan", allow: ["edit"], enabled: true, createdAt: 1, updatedAt: 1, runs: [], next: now + 3_600_000, when: "Weekdays at 08:30", running: null, ...over,
});
let list: any[] = [];
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c_run", title: "Automation: Morning review", cwd: "/work/repo", mode: "plan", kind: "code", updatedAt: now }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "_localcode/agents/kinds": () => [],
  "_localcode/automations/list": () => ({ automations: list, clock: true }),
  "_localcode/automations/run": () => ({ chatId: "c_run" }),
  "_localcode/automations/set": (p: any) => ({ automation: view({ enabled: p.enabled, next: p.enabled ? now + 3_600_000 : null }) }),
  "session/load": () => ({}),
});

const app = await import("../state/app");
const auto = await import("../state/automations");
const { Automations, when } = await import("./Automations");

let root: HTMLDivElement;
beforeAll(async () => { await app.start(); });
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  asked.length = 0;
  app.page.value = "automations";
});
afterEach(() => {
  render(null, root);
  root.remove();
  auto.automationDraft.value = null;
});

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const show = async (items: any[]) => {
  list = items;
  await act(() => { render(<Automations />, root); });
  await settle();
};
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const click = (el: Element | null | undefined, init: MouseEventInit = {}) => act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("the list", () => {
  it("shows each automation with its knot, schedule, next and last run", async () => {
    await show([view({ runs: [{ id: "r_000000000001", at: now - 2 * 3_600_000, chatId: "c_run", result: "failed", by: "schedule", note: "boom" }] })]);
    const row = root.querySelector(".auto-row")!;
    expect(row.querySelector(".auto-title")!.textContent).toBe("Morning review");
    expect(row.querySelector(".auto-when")!.textContent).toMatch(/^Weekdays at 08:30 · Next (today|tomorrow) \d\d:\d\d$/);
    expect(row.querySelector(".auto-knot")!.getAttribute("aria-label")).toBe("Last run failed");
    expect(row.querySelector(".auto-last")!.textContent).toBe("Last run failed 2h agoOpen chat");
    expect(row.querySelector("[role=switch]")!.getAttribute("aria-checked")).toBe("true");
  });

  it("runs one now and opens the run's chat", async () => {
    await show([view({ runs: [{ id: "r_000000000001", at: now - 60_000, chatId: "c_run", result: "done", by: "manual" }] })]);
    await click(button("Run now"));
    await settle();
    expect(asked.some((a) => a.method === "_localcode/automations/run" && a.params.id === "a_000000000001")).toBe(true);
    await click(button("Open chat"));
    await settle();
    expect(app.activeId.value).toBe("c_run");
    expect(app.page.value).toBe("chat");
  });

  it("says a run is going on, and turns Run now off meanwhile", async () => {
    await show([view({ running: { runId: "r_000000000002", chatId: "c_run" } })]);
    expect(root.querySelector(".auto-last")!.textContent).toBe("Running nowOpen chat");
    expect(root.querySelector(".auto-knot")!.className).toContain("is-running");
    expect((button("Running") as HTMLButtonElement).disabled).toBe(true);
  });

  it("turns one off with its switch", async () => {
    await show([view()]);
    await click(root.querySelector("[role=switch]"));
    await settle();
    expect(asked.find((a) => a.method === "_localcode/automations/set")!.params).toEqual({ id: "a_000000000001", enabled: false });
    expect(root.querySelector(".auto-when")!.textContent).toContain("Off");
  });

  it("opens the editor in place, and Escape closes it before the page", async () => {
    await show([view()]);
    await click(root.querySelector(".auto-head"));
    expect(root.querySelector(".auto-editor")).not.toBeNull();
    expect((root.querySelector(".auto-editor input") as HTMLInputElement).value).toBe("Morning review");
    expect(root.querySelector(".auto-check[aria-checked=true]")!.textContent).toBe("File changes");
    await key(root.querySelector(".automations-page")!, "Escape");
    expect(auto.automationDraft.value).toBeNull();
    expect(app.page.value).toBe("automations");
  });
});

describe("an empty page", () => {
  it("offers starting points that open the editor filled in", async () => {
    await show([]);
    expect(root.querySelector(".set-list-none")!.textContent).toMatch(/No automations yet/);
    await click(button("Review the changes every weekday morning"));
    expect(auto.automationDraft.value).toMatchObject({ id: null, name: "Morning review", prompt: "/review", kind: "weekdays" });
    expect(root.querySelector(".auto-new .auto-editor")).not.toBeNull();
  });

  it("says what is missing instead of sending it", async () => {
    await show([]);
    auto.automationDraft.value = { ...auto.newDraft(), cwd: "/work/repo" };
    await settle();
    await click(button("Add"));
    const form = root.querySelector(".auto-editor") as HTMLFormElement;
    await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(root.querySelector(".auto-editor .set-error")!.textContent).toBe("Give it a name.");
    expect(asked.some((a) => a.method === "_localcode/automations/save")).toBe(false);
  });
});

describe("the texts", () => {
  it("say coming times the short way", () => {
    const base = new Date(2026, 11, 2, 12, 0).getTime();
    expect(when(new Date(2026, 11, 2, 18, 5).getTime(), base)).toBe("today 18:05");
    expect(when(new Date(2026, 11, 3, 9, 0).getTime(), base)).toBe("tomorrow 09:00");
    expect(when(new Date(2026, 11, 7, 9, 0).getTime(), base)).toBe("Mon 7 Dec 09:00");
    expect(when(new Date(2027, 0, 4, 9, 0).getTime(), base)).toBe("Mon 4 Jan 2027 09:00");
  });

  it("have no dashes for pauses", async () => {
    await show([view()]);
    await click(root.querySelector(".auto-head"));
    expect(root.textContent).not.toMatch(/[\u2013\u2014]/);
  });
});
