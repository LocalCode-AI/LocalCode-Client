// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

// The app was built for one agent version (VITE_AGENT_VERSION); the agent may report another.
let agentVersion = "0.11.0";
let lineCb: (l: string) => void = () => {};
const handlers: Record<string, () => unknown> = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [{ id: "updateCheck", group: "g", label: "", hint: "", kind: "toggle", value: "off", on: false }] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: [] }),
  "_localcode/info": () => ({ version: agentVersion, configPath: "", workspaceDir: "" }),
};

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      queueMicrotask(() => {
        const h = handlers[msg.method];
        const reply = h ? { result: h() ?? null } : { error: { code: -32601, message: "nope" } };
        lineCb(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...reply }));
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

vi.stubEnv("VITE_AGENT_VERSION", "0.11.0");
vi.stubEnv("VITE_AGENT_COMMIT", "0123456789abcdef0123456789abcdef01234567");
const app = await import("./app");

describe("the agent version the app was built for", () => {
  it("says nothing when the agent is that version", async () => {
    await app.start();
    expect(app.agentVersions.value).toEqual({ running: "0.11.0", expected: "0.11.0" });
    expect(app.versionNotice.value).toBeNull();
    expect(app.bundledAgentCommit).toBe("0123456789abcdef0123456789abcdef01234567");
  });

  it("gives a quiet notice for another version, not a failure, until the UI has shown it", async () => {
    agentVersion = "0.10.0";
    await app.restartAgent();
    expect(app.agentStatus.value).toEqual({ running: true, error: null });
    expect(app.agentVersions.value).toEqual({ running: "0.10.0", expected: "0.11.0" });
    const text = "This app was built for LocalCode 0.11.0, and the agent is 0.10.0. Some features may not work.";
    expect(app.versionNotice.value).toBe(text);
    // Computing it is not showing it: a restart before the UI showed it keeps the notice.
    await app.restartAgent();
    expect(app.versionNotice.value).toBe(text);

    app.markVersionNoticeShown();
    app.dismissVersionNotice();
    expect(app.versionNotice.value).toBeNull();
    // Shown once: a restart (or the next start) with the same pair stays quiet; Settings still has both versions.
    await app.restartAgent();
    expect(app.versionNotice.value).toBeNull();
    expect(app.agentVersions.value).toEqual({ running: "0.10.0", expected: "0.11.0" });
  });

  it("tells about a new pair again", async () => {
    agentVersion = "0.9.0";
    await app.restartAgent();
    expect(app.versionNotice.value).toBe("This app was built for LocalCode 0.11.0, and the agent is 0.9.0. Some features may not work.");
  });
});

describe("an agent whose version says nothing", () => {
  it("gets no notice unless it reports a release version (x.y.z, not 0.0.0, the development stand-in)", async () => {
    for (const v of ["0.0.0", "", "0.11", "0.12.0-dev", "dev"]) {
      agentVersion = v;
      await app.restartAgent();
      expect(app.versionNotice.value, JSON.stringify(v)).toBeNull();
    }
  });
});
