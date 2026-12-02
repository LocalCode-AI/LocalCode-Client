// @vitest-environment jsdom
// Thinking on or off: a small switch in the chat's header next to the model, only for a model the
// agent says can be told (a config option of category thought_level). Picking a value sets it for
// that chat through session/set_config_option; beside other chats each column sets its own chat's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
const sent: Array<{ method: string; params: any }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.method === undefined || msg.id === undefined) return;
      sent.push({ method: msg.method, params: msg.params });
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params)) ?? null }));
        } catch (e: any) {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: e.message } }));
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

const option = (current: string, values = ["auto", "on", "off"]) => ({
  id: "thinking", name: "Thinking", description: "Whether the model thinks before it answers", category: "thought_level", type: "select",
  currentValue: current,
  options: values.map((v) => ({ value: v, name: v[0].toUpperCase() + v.slice(1) })),
});
const notify = (sessionId: string, configOptions: unknown[]) =>
  lineCb(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "config_option_update", configOptions } } }));

const chat = (id: string, title: string) => ({ id, title, cwd: "/repo", mode: "build", kind: "code", updatedAt: 1 });
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [chat("c_a", "Alpha"), chat("c_b", "Beta")],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3:8b", models: ["qwen3:8b"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
  "session/set_config_option": (p: any) => {
    if (p.value === "max") throw new Error("thinking takes one of: auto, on, off");
    return { configOptions: [option(p.value)] };
  },
});

const app = await import("../state/app");
const ui = await import("../state/ui");
const split = await import("../state/split");
const { ChatView } = await import("./ChatView");

let root: HTMLDivElement;
beforeAll(async () => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  localStorage.clear();
  await app.start();
  split.installSplit();
});
beforeEach(async () => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  split.columns.value = [];
  split.widths.value = [];
  split.windowWidth.value = 1400;
  ui.headerPicker.value = null;
  sent.length = 0;
  await app.openChat("c_a");
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const mount = () => act(() => { render(<main class="main"><ChatView /></main>, root); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".thinking-button")];

describe("the thinking switch", () => {
  it("shows only for a model that can be told, and goes when the model changes", async () => {
    await mount();
    expect(buttons()).toHaveLength(0);
    await act(() => notify("c_a", [option("auto")]));
    await settle();
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0].textContent).toContain("Thinking");
    expect(buttons()[0].textContent).toContain("auto");
    expect(buttons()[0].getAttribute("aria-label")).toBe("Thinking: Auto");
    await act(() => notify("c_a", []));
    await settle();
    expect(buttons()).toHaveLength(0);
  });

  it("picks a value for this chat through session/set_config_option", async () => {
    await act(() => notify("c_a", [option("auto")]));
    await mount();
    await act(() => { buttons()[0].click(); });
    const items = [...root.querySelectorAll<HTMLElement>(".picker-item")];
    expect(items.map((i) => i.querySelector(".picker-label")?.textContent)).toEqual(["Auto", "On", "Off"]);
    await act(() => { items[2].click(); });
    await settle();
    expect(sent.filter((s) => s.method === "session/set_config_option").map((s) => s.params))
      .toEqual([{ sessionId: "c_a", configId: "thinking", value: "off" }]);
    expect(buttons()[0].textContent).toContain("off");
  });

  it("/think in the composer opens it; a refused value says why in the chat", async () => {
    await act(() => notify("c_a", [option("auto")]));
    await mount();
    await act(() => { ui.headerPicker.value = "thinking"; });
    expect(root.querySelector(".picker")).not.toBeNull();
    await act(async () => { await app.setConfigOption("c_a", "thinking", "max"); });
    await settle();
    const notes = app.chatState("c_a").value.items.filter((i) => i.type === "notice").map((i: any) => i.text);
    expect(notes.at(-1)).toContain("thinking takes one of");
  });

  it("beside another chat, each column shows and sets its own chat's", async () => {
    await act(() => notify("c_a", [option("off")]));
    split.openBeside("c_b");
    await mount();
    await settle();
    // The agent sends a chat's options again once it is loaded (the load starts it afresh).
    await act(() => notify("c_b", [option("on")]));
    await settle();
    const cols = [...root.querySelectorAll<HTMLElement>(".split > .split-col")];
    expect(cols).toHaveLength(2);
    const [a, b] = cols.map((c) => c.querySelector<HTMLButtonElement>(".thinking-button")!);
    expect(a.textContent).toContain("off");
    expect(b.textContent).toContain("on");
    // A press in the other column focuses it, then the click opens its own picker.
    await act(() => { b.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await act(() => { b.click(); });
    const auto = [...cols[1].querySelectorAll<HTMLElement>(".picker-item")][0];
    await act(() => { auto.click(); });
    await settle();
    expect(sent.filter((s) => s.method === "session/set_config_option").at(-1)?.params).toEqual({ sessionId: "c_b", configId: "thinking", value: "auto" });
    expect(app.chatState("c_a").value.configOptions?.[0].currentValue).toBe("off");
  });
});
