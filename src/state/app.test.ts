// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

// A scripted agent behind a fake transport: each test sets what the next prompt does.
type Handler = (params: any, notify: (update: unknown) => void) => unknown;
const handlers: Record<string, Handler> = {};
let lineCb: (l: string) => void = () => {};
let session = 0;
/** Notifications the app sent, in order. */
const notes: Array<{ method: string; params: unknown }> = [];

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) { notes.push({ method: msg.method, params: msg.params }); return; }
      const notify = (update: unknown) => lineCb(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params?.sessionId, update } }));
      queueMicrotask(async () => {
        const h = handlers[msg.method];
        if (!h) { lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "nope" } })); return; }
        try {
          lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: (await h(msg.params, notify)) ?? null }));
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

const settingsPayload = (updateCheck: boolean) => ({
  groups: ["g"],
  settings: [
    { id: "model", group: "g", label: "model", hint: "", kind: "action", value: "qwen3:8b" },
    { id: "url", group: "g", label: "address", hint: "", kind: "text", value: "http://localhost:11434", raw: "http://localhost:11434" },
    { id: "updateCheck", group: "g", label: "update check", hint: "", kind: "toggle", value: updateCheck ? "on" : "off", on: updateCheck },
  ],
});

const updateCheck = vi.fn(() => ({ latestVersion: "0.11.0", installMethod: "npm", updateCommand: "x" }));
Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  // The update check is on, and still the agent is never asked.
  "_localcode/settings/get": () => settingsPayload(true),
  "_localcode/settings/set": () => settingsPayload(false),
  "_localcode/models/list": () => ({ provider: "ollama", current: "qwen3:8b", models: ["qwen3:8b"] }),
  "_localcode/info": () => ({ version: "0.10.0", configPath: "", workspaceDir: "" }),
  "_localcode/update/check": updateCheck,
  "session/new": () => ({ sessionId: `s${++session}`, modes: { currentModeId: "build", availableModes: [] } }),
});

const offline: Handler = (p, notify) => {
  notify({ sessionUpdate: "notice", severity: "error", title: "Ollama is not reachable.", code: "provider_unreachable" });
  return { stopReason: "end_turn" };
};
const fine: Handler = (p, notify) => {
  notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } });
  return { stopReason: "end_turn" };
};

const app = await import("./app");

beforeAll(async () => {
  await app.start();
  await app.newChat("/project");
});

describe("app state", () => {
  it("never asks the agent for its npm update check: the app updates itself, agent included", () => {
    expect(updateCheck).not.toHaveBeenCalled();
  });

  it("raises the server banner on a live provider error and clears it after a clean turn", async () => {
    handlers["session/prompt"] = offline;
    await app.send("explain");
    expect(app.serverDown.value).toBe(true);
    handlers["session/prompt"] = fine;
    await app.send("again");
    expect(app.serverDown.value).toBe(false);
  });

  it("keeps the banner when the next turn fails too", async () => {
    handlers["session/prompt"] = offline;
    await app.send("one");
    await app.send("two");
    expect(app.serverDown.value).toBe(true);
  });

  it("clears the server banner when the address changes", async () => {
    app.serverDown.value = true;
    expect(await app.setSetting("temperature", 0.2)).toBeNull();
    expect(app.serverDown.value).toBe(true);
    expect(await app.setSetting("url", "http://localhost:11435")).toBeNull();
    expect(app.serverDown.value).toBe(false);
  });

  it("returns the agent's refusal of a setting", async () => {
    handlers["_localcode/settings/set"] = () => { throw new Error("trusted may only lose folders"); };
    expect(await app.setSetting("trusted", ["/new"])).toBe("trusted may only lose folders");
  });

  it("keeps the configured model when the server cannot list models", async () => {
    handlers["_localcode/models/list"] = () => { throw new Error("fetch failed"); };
    await app.reloadModels();
    expect(app.models.value).toMatchObject({ current: "qwen3:8b", models: [] });
  });
});

describe("opening a chat", () => {
  const said = (who: "user" | "agent", text: string) => ({
    sessionUpdate: who === "user" ? "user_message_chunk" : "agent_message_chunk", content: { type: "text", text },
  });
  const later = () => new Promise((r) => setTimeout(r, 5));
  const listChat = (id: string) => {
    app.chats.value = [{ id, title: id, cwd: "/project", mode: "build", updatedAt: 0 }, ...app.chats.value];
  };
  const shape = (id: string) => app.chatState(id).value.items.map((i) => `${i.type}:${"text" in i ? i.text : ""}`);

  it("reuses a load that is already running, so the transcript shows once", async () => {
    let loads = 0;
    handlers["session/load"] = async (p, notify) => {
      loads++;
      notify(said("user", "why"));
      await later();
      notify(said("agent", "because"));
      return {};
    };
    listChat("twice");
    // A double click on the row, or a palette pick while it loads.
    await Promise.all([app.openChat("twice"), app.openChat("twice")]);
    expect(loads).toBe(1);
    expect(shape("twice")).toEqual(["user:why", "assistant:because"]);
  });

  it("a send right after opening waits for that load instead of starting another", async () => {
    let loads = 0;
    const order: string[] = [];
    handlers["session/load"] = async (p, notify) => {
      loads++;
      order.push("load");
      notify(said("user", "why"));
      await later();
      notify(said("agent", "because"));
      order.push("loaded");
      return {};
    };
    handlers["session/prompt"] = (p, notify) => { order.push("prompt"); return fine(p, notify); };
    listChat("quick");
    void app.openChat("quick");
    expect(await app.send("and then?")).toBe(true);
    expect(loads).toBe(1);
    expect(order).toEqual(["load", "loaded", "prompt"]);
    expect(shape("quick")).toEqual(["user:why", "assistant:because", "user:and then?", "assistant:ok"]);
  });
});

describe("closing the window", () => {
  it("cancels the turns that run, and only those", async () => {
    handlers["session/prompt"] = () => new Promise(() => {}); // still working when the window closes
    const busy = (await app.newChat("/project"))!;
    void app.send("refactor everything");
    await new Promise((r) => setTimeout(r, 0));
    const idle = (await app.newChat("/project"))!;
    notes.length = 0;
    await app.cancelForClose();
    expect(notes).toEqual([{ method: "session/cancel", params: { sessionId: busy } }]);
    expect(idle).not.toBe(busy);
  });
});

describe("titleGuess", () => {
  it("keeps short messages and drops mentions", () => {
    expect(app.titleGuess("  fix   the @src/a.ts login bug ")).toBe("fix the login bug");
  });

  it("cuts a long message at the last word that ends by char 60", () => {
    const text = "Please refactor the authentication module so that sessions expire after thirty minutes";
    const t = app.titleGuess(text);
    expect(t).toBe("Please refactor the authentication module so that sessions…");
    expect(t.length).toBeLessThanOrEqual(61);
  });

  it("cuts hard when the only space is early", () => {
    const text = `short ${"x".repeat(80)}`;
    expect(app.titleGuess(text)).toBe(`${text.slice(0, 60)}…`);
  });
});
