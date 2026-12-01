import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpClient } from "./client";
import type { Transport } from "./transport";
import type { PermissionRequest, SessionUpdate } from "./types";

/** The agent end of an in-memory transport: sees what the client sent, pushes lines back. */
function pair() {
  const sent: string[] = [];
  const lineCbs: Array<(l: string) => void> = [];
  const exitCbs: Array<(c: number | null) => void> = [];
  const transport: Transport = {
    send: (line) => { sent.push(line); },
    onLine: (cb) => { lineCbs.push(cb); },
    onStderr: () => {},
    onExit: (cb) => { exitCbs.push(cb); },
    restart: async () => {},
    flush: async () => {},
  };
  return {
    transport,
    sent,
    messages: () => sent.map((l) => JSON.parse(l)),
    push: (msg: unknown) => lineCbs.forEach((cb) => cb(typeof msg === "string" ? msg : JSON.stringify(msg))),
    exit: (code: number | null) => exitCbs.forEach((cb) => cb(code)),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => { vi.restoreAllMocks(); });

describe("AcpClient", () => {
  it("matches responses to requests by id", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const first = client.request<{ n: number }>("one", { x: 1 });
    const second = client.request<{ n: number }>("two");
    const [m1, m2] = a.messages();
    expect(m1).toEqual({ jsonrpc: "2.0", id: m1.id, method: "one", params: { x: 1 } });
    expect(m2).toEqual({ jsonrpc: "2.0", id: m2.id, method: "two" });
    expect(Number.isInteger(m1.id) && Number.isInteger(m2.id) && m1.id !== m2.id).toBe(true);
    // Answer out of order; an unknown id is dropped and never answered.
    a.push({ jsonrpc: "2.0", id: 999, result: { n: 0 } });
    a.push({ jsonrpc: "2.0", id: m2.id, result: { n: 2 } });
    a.push({ jsonrpc: "2.0", id: m1.id, result: { n: 1 } });
    await expect(first).resolves.toEqual({ n: 1 });
    await expect(second).resolves.toEqual({ n: 2 });
    expect(a.sent).toHaveLength(2);
  });

  it("rejects a request with the JSON-RPC error", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const p = client.request("session/prompt", { sessionId: "nope" });
    const { id } = a.messages()[0];
    a.push({ jsonrpc: "2.0", id, error: { code: -32002, message: "Unknown session" } });
    await expect(p).rejects.toEqual({ code: -32002, message: "Unknown session" });
  });

  it("rejects pending requests when the agent exits", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const p = client.request("session/prompt");
    a.exit(1);
    // A sentence, never the raw "agent exited", since it can reach a chat or the banner.
    await expect(p).rejects.toMatchObject({ code: -32603, message: "The agent stopped." });
  });

  it("sends notifications without an id", () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    client.notify("session/cancel", { sessionId: "s1" });
    expect(a.messages()).toEqual([{ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "s1" } }]);
  });

  it("dispatches session/update to every listener", () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const seen: Array<[string, SessionUpdate]> = [];
    const other: string[] = [];
    client.onUpdate((sid, u) => seen.push([sid, u]));
    client.onUpdate((sid) => other.push(sid));
    const update: SessionUpdate = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } };
    a.push({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } });
    expect(seen).toEqual([["s1", update]]);
    expect(other).toEqual(["s1"]);
    expect(a.sent).toHaveLength(0); // notifications get no reply
  });

  it("answers a permission request through onPermission", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const asked: PermissionRequest[] = [];
    client.onPermission(async (req) => {
      asked.push(req);
      return { outcome: "selected", optionId: "always" };
    });
    const req: PermissionRequest = {
      sessionId: "s1",
      toolCall: { toolCallId: "t1" },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "always", name: "Always in this folder", kind: "allow_always" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    };
    a.push({ jsonrpc: "2.0", id: 7, method: "session/request_permission", params: req });
    await flush();
    expect(asked).toEqual([req]);
    expect(a.messages()).toEqual([{ jsonrpc: "2.0", id: 7, result: { outcome: { outcome: "selected", optionId: "always" } } }]);
  });

  it("turns handler failures and unknown methods into JSON-RPC errors", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    a.push({ jsonrpc: "2.0", id: 1, method: "session/request_permission", params: {} });
    await flush();
    client.onPermission(async () => { throw new Error("boom"); });
    a.push({ jsonrpc: "2.0", id: 2, method: "session/request_permission", params: {} });
    a.push({ jsonrpc: "2.0", id: 3, method: "fs/read_text_file", params: {} });
    await flush();
    const byId = Object.fromEntries(a.messages().map((m) => [m.id, m]));
    expect(byId[1].error.code).toBe(-32601);
    expect(byId[2].error).toEqual({ code: -32603, message: "boom" });
    expect(byId[3].error.code).toBe(-32601);
  });

  it("sends each message as exactly one line", () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    client.request("session/prompt", { prompt: [{ type: "text", text: "line one\nline two\r\nthree" }] });
    client.notify("x", { s: "a\nb" });
    expect(a.sent).toHaveLength(2);
    for (const line of a.sent) expect(line).not.toMatch(/[\r\n]/);
    expect(a.messages()[0].params.prompt[0].text).toBe("line one\nline two\r\nthree");
  });

  it("ignores malformed lines with a console warning", async () => {
    const a = pair();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new AcpClient(a.transport);
    const p = client.request<string>("ping");
    a.push("{not json");
    a.push("[1,2]");
    a.push("42");
    a.push("   ");
    expect(warn).toHaveBeenCalledTimes(3);
    expect(a.sent).toHaveLength(1); // nothing answered
    a.push({ jsonrpc: "2.0", id: a.messages()[0].id, result: "pong" });
    await expect(p).resolves.toBe("pong");
  });

  it("initialize sends the client info and capabilities", async () => {
    const a = pair();
    const client = new AcpClient(a.transport);
    const p = client.initialize();
    const m = a.messages()[0];
    expect(m.method).toBe("initialize");
    expect(m.params.protocolVersion).toBe(1);
    expect(m.params.clientInfo).toMatchObject({ name: "localcode-desktop", title: "LocalCode" });
    expect(typeof m.params.clientInfo.version).toBe("string");
    expect(m.params.clientCapabilities).toEqual({ session: { notices: {} } });
    const result = { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: "localcode", title: "LocalCode", version: "1.0.0" }, authMethods: [] };
    a.push({ jsonrpc: "2.0", id: m.id, result });
    await expect(p).resolves.toEqual(result);
  });
});
