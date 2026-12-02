// @vitest-environment jsdom
// A reload of the page brings the Usage page back with its range and asks again; a new start of
// the app (an empty sessionStorage) begins with the chat.
import { describe, expect, it, vi } from "vitest";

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

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [{ id: "c_a", title: "Alpha", cwd: "/repo", mode: "build", kind: "code", updatedAt: Date.now(), running: true }],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/load": () => ({}),
  "_localcode/usage": (p: any) => { asked.push(p); return null; },
});

// What the page kept before it reloaded, with a range that is not one.
sessionStorage.setItem("localcode.openChat", "c_a");
sessionStorage.setItem("localcode.usage", "1");
sessionStorage.setItem("localcode.usageRange", "30d");

const app = await import("./app");
const us = await import("./usage");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("after a reload of the page", () => {
  it("opens Usage again with its range, asks for it, and forgets it once closed", async () => {
    us.installUsage();
    await app.start();
    await tick();
    await tick();
    expect(app.page.value).toBe("usage");
    expect(us.usageRange.value).toBe("30d");
    expect(asked.at(-1)?.range).toBe("30d");
    // The chat that ran through the reload still runs behind the page.
    expect(app.chats.value.find((c) => c.id === "c_a")?.running).toBe(true);
    us.setUsageRange("today");
    expect(sessionStorage.getItem("localcode.usageRange")).toBe("today");
    app.page.value = "settings";
    expect(sessionStorage.getItem("localcode.usage")).toBe("1");
    app.page.value = "chat";
    expect(sessionStorage.getItem("localcode.usage")).toBeNull();
  });

  it("takes no range it does not know", () => {
    us.usageRange.value = "7d";
    us.setUsageRange("year" as never);
    expect(us.usageRange.value).toBe("7d");
  });
});
