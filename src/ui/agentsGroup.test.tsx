// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentInfo, SettingsPayload } from "../acp/types";

const calls: Array<{ method: string; params: any }> = [];
let list: { agents: AgentInfo[]; self: Record<string, string> };
const handlers: Record<string, (p: any) => unknown> = {};
const fake = {
  request: vi.fn(async (method: string, params?: any) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (!h) throw { code: -32601, message: `Method not found: ${method}` };
    return h(params);
  }),
};
vi.mock("../state/app", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/app")>();
  return { ...real, agentClient: () => (real.agentStatus.value.running ? fake : null) };
});

const app = await import("../state/app");
const agents = await import("../state/agents");
const { Sidebar } = await import("./Sidebar");
const { UserMessage } = await import("./Message");
const { Permission } = await import("./Permission");
const tick = () => new Promise((r) => setTimeout(r, 0));

const agent = (id: string, name: string, kind: AgentInfo["kind"], state: AgentInfo["state"], cwd = ""): AgentInfo =>
  ({ id, name, kind, cwd, state, pid: 1, updatedAt: 1 });
const hub = (on: boolean): SettingsPayload => ({
  groups: ["Agent"],
  settings: [{ id: "hub", group: "Agent", label: "Talk to other agents", hint: "", kind: "toggle", value: on ? "on" : "off", on }],
});

let root: HTMLElement;
beforeEach(async () => {
  calls.length = 0;
  list = {
    agents: [
      agent("a_me", "Fix the login", "localcode", "working", "/p/web"),
      agent("a_be", "backend", "localcode", "working", "/p/api-server"),
      agent("a_cl", "claude", "foreign", "done"),
      agent("a_cx", "codex", "foreign", "blocked"),
      agent("a_ix", "notes", "localcode", "idle", "/p/notes"),
    ],
    self: { s1: "a_me" },
  };
  handlers["_localcode/agents/list"] = () => structuredClone(list);
  handlers["_localcode/agents/read"] = (p) => (p.target === "a_cl" ? { answer: "All **42** tests pass.", state: "done" } : { answer: null, state: "idle" });
  handlers["_localcode/agents/send"] = () => ({});
  app.chats.value = [{ id: "s1", title: "Fix the login", cwd: "/p/web", mode: "build", kind: "code", updatedAt: 1 }];
  app.page.value = "chat";
  app.settings.value = hub(true);
  app.agentStatus.value = { running: true, error: null };
  await agents.loadAgents();
  root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<Sidebar />, root); });
});
afterEach(async () => {
  agents.agentPanel.value = null;
  await act(() => { render(null, root); });
  root.remove();
});

const rows = () => [...root.querySelectorAll<HTMLElement>(".agent-row")];

describe("the agents group", () => {
  it("lists the other agents under a mono label, with a knot in each state and the kind of a foreign agent", () => {
    expect(root.querySelector(".side-agents .side-group-name")?.textContent).toBe("on this computer");
    // This app's own chat is in the chat list already.
    expect(rows().map((r) => r.querySelector(".side-row-title")!.textContent)).toEqual(["backend", "notes", "claude", "codex"]);
    expect(rows().map((r) => r.querySelector(".agent-knot")!.className)).toEqual([
      "agent-knot is-working", "agent-knot is-idle", "agent-knot is-done", "agent-knot is-blocked",
    ]);
    expect(rows().map((r) => r.querySelector(".agent-knot")!.getAttribute("aria-label"))).toEqual(["Working", "Idle", "Done", "Waiting for permission"]);
    // A LocalCode session names its folder, a foreign agent its kind.
    expect(rows().map((r) => r.querySelector(".side-row-time")!.textContent)).toEqual(["api-server", "notes", "claude", "codex"]);
  });

  it("is gone with the hub off, and when nobody else is there", async () => {
    await act(async () => { list = { agents: [list.agents[0]], self: list.self }; await agents.loadAgents(); });
    // No heading and no empty line: that room goes to the chats.
    expect(root.querySelector(".side-agents")).toBe(null);
    await act(async () => { app.settings.value = hub(false); await tick(); });
    expect(root.querySelector(".side-agents")).toBe(null);
  });

  it("opens an agent's panel with its last answer, and messages it from the field", async () => {
    await act(async () => { rows()[2].click(); await tick(); });
    // The answer is read once the panel is open.
    await act(async () => { await tick(); });
    const panel = root.querySelector<HTMLElement>(".agent-panel")!;
    expect(panel.getAttribute("aria-label")).toBe("claude");
    expect(panel.querySelector(".agent-panel-text")?.textContent).toContain("All 42 tests pass.");
    const field = panel.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(field.placeholder).toBe("Message claude");
    expect(document.activeElement).toBe(field);

    await act(async () => {
      field.value = "Please review the diff";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
    });
    expect(calls.find((c) => c.method === "_localcode/agents/send")?.params).toEqual({ target: "a_cl", text: "Please review the diff" });
    expect(panel.querySelector(".agent-panel-note")?.textContent).toBe("Sent to claude.");
    expect(field.value).toBe("");

    // A refusal stays in the panel, in words, with the text kept.
    handlers["_localcode/agents/send"] = () => { throw { code: -32002, message: "claude is still on your last message." }; };
    await act(async () => { field.value = "And again"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { panel.querySelector<HTMLFormElement>("form")!.requestSubmit(); await tick(); });
    expect(panel.querySelector(".agent-panel-note.is-error")?.textContent).toBe("claude is still on your last message.");
    expect(field.value).toBe("And again");

    // Escape closes it.
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(agents.agentPanel.value).toBe(null);
  });

  it("never answers an open permission: Enter and Escape in its empty field belong to the panel", async () => {
    // The open chat waits for a yes or no on a step.
    const step = { type: "tool" as const, id: "t1", title: "Edit src/a.ts", kind: "edit", status: "pending" as const, output: "" };
    const options = [{ optionId: "allow", name: "Allow", kind: "allow_once" as const }, { optionId: "deny", name: "Deny", kind: "reject_once" as const }];
    app.activeId.value = "s1";
    app.chatState("s1").value = { items: [step], running: true, mode: "build", permission: { toolCallId: "t1", options } };
    const host = document.createElement("div");
    document.body.append(host);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    await act(() => { render(<Permission item={step} />, host); });
    // Long after the card appeared, so its keys are armed.
    clock.mockImplementation(() => now + 5000);

    await act(async () => { rows()[2].click(); await tick(); });
    const field = root.querySelector<HTMLTextAreaElement>(".agent-panel textarea")!;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("");
    const key = (k: string) => field.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    await act(async () => { key("Enter"); await tick(); });
    expect(app.chatState("s1").value.permission?.toolCallId).toBe("t1");
    expect(calls.some((c) => c.method === "_localcode/agents/send")).toBe(false);
    await act(async () => { key("Escape"); await tick(); });
    expect(app.chatState("s1").value.permission?.toolCallId).toBe("t1");
    expect(agents.agentPanel.value).toBe(null);

    // The control: the same Enter with the focus on the page answers it.
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await tick(); });
    expect(app.chatState("s1").value.permission).toBeUndefined();
    clock.mockRestore();
    await act(() => { render(null, host); });
    host.remove();
  });
});

describe("a delivered message", () => {
  it("names its sender above the bubble; your own has no line", async () => {
    const host = document.createElement("div");
    await act(() => { render(<UserMessage item={{ type: "user", id: "i0", text: "Can you update the changelog?", from: "backend" }} />, host); });
    expect(host.querySelector(".user-from")?.textContent).toBe("From backend");
    expect(host.querySelector(".user-from + .user-text")?.textContent).toBe("Can you update the changelog?");
    await act(() => { render(<UserMessage item={{ type: "user", id: "i1", text: "hi" }} />, host); });
    expect(host.querySelector(".user-from")).toBe(null);
  });
});
