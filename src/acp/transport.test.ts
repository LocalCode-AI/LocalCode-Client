import { describe, expect, it } from "vitest";
import { AcpClient } from "./client";
import { lineTransport, type AgentEvents, type Backend } from "./transport";

/** A backend whose process can be up or down; records what reached it, in order. */
function fakeBackend(opts: { up?: boolean } = {}) {
  let up = opts.up ?? true;
  let ev!: AgentEvents;
  let markReady!: () => void;
  const ready = new Promise<void>((r) => { markReady = r; });
  const log: string[] = [];
  const connect = (events: AgentEvents): Backend => {
    ev = events;
    return {
      ready,
      deliver: async (line) => {
        if (!up) throw new Error("The LocalCode agent is not running.");
        log.push(JSON.parse(line).method);
      },
      restart: async () => { log.push("<restart>"); up = true; },
    };
  };
  return {
    connect, log, markReady,
    events: () => ev,
    down: () => { up = false; },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("lineTransport", () => {
  it("rejects a request sent while the agent is down, then works after restart", async () => {
    const b = fakeBackend({ up: false });
    const t = lineTransport(b.connect);
    const stderr: string[] = [];
    const reasons: Array<string | undefined> = [];
    t.onStderr((l) => stderr.push(l));
    t.onExit((_c, r) => reasons.push(r));
    const client = new AcpClient(t);
    b.markReady();
    await expect(client.request("session/prompt")).rejects.toMatchObject({ code: -32603 });
    expect(reasons).toEqual(["The LocalCode agent is not running."]);
    expect(stderr).toEqual([]);
    await t.restart();
    const after = client.request("initialize");
    await flush();
    expect(b.log).toEqual(["<restart>", "initialize"]);
    void after.catch(() => {});
  });

  it("rejects an in-flight request on restart", async () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    const client = new AcpClient(t);
    const exits: Array<number | null> = [];
    t.onExit((c) => exits.push(c));
    b.markReady();
    const prompt = client.request("session/prompt");
    await flush();
    expect(b.log).toEqual(["session/prompt"]);
    await t.restart();
    await expect(prompt).rejects.toMatchObject({ code: -32603 });
    expect(exits).toEqual([null]);
  });

  it("drops lines queued for a process that exited before the transport was ready", async () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    const client = new AcpClient(t);
    const p = client.request("initialize");
    b.events().stderr("Cannot reach the dev bridge.");
    b.events().exit(null);
    await expect(p).rejects.toMatchObject({ code: -32603 });
    b.markReady();
    client.notify("later");
    await flush();
    expect(b.log).toEqual(["later"]);
  });

  it("keeps sends and restarts in call order", async () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    t.send(JSON.stringify({ method: "a" }));
    t.send(JSON.stringify({ method: "b" }));
    const restarted = t.restart();
    b.markReady();
    await restarted;
    t.send(JSON.stringify({ method: "c" }));
    await flush();
    // Lines queued ahead of the restart still go to the old process first.
    expect(b.log).toEqual(["a", "b", "<restart>", "c"]);
  });

  it("flush resolves once every line sent before it reached the process", async () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    t.send(JSON.stringify({ method: "session/cancel" }));
    let done = false;
    const flushed = t.flush().then(() => { done = true; return [...b.log]; });
    await flush();
    expect(done).toBe(false); // not ready yet, so nothing went out
    b.markReady();
    expect(await flushed).toEqual(["session/cancel"]);
  });

  it("flush still resolves when the process is gone", async () => {
    const b = fakeBackend({ up: false });
    const t = lineTransport(b.connect);
    t.send(JSON.stringify({ method: "session/cancel" }));
    b.markReady();
    await expect(t.flush()).resolves.toBeUndefined();
  });

  it("passes the backend's reason along with an exit", () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    const exits: Array<[number | null, string | undefined]> = [];
    t.onExit((c, r) => exits.push([c, r]));
    b.events().exit(1, "The LocalCode agent exited with code 1.");
    expect(exits).toEqual([[1, "The LocalCode agent exited with code 1."]]);
  });

  it("forwards backend lines and exits to listeners", () => {
    const b = fakeBackend();
    const t = lineTransport(b.connect);
    const lines: string[] = [];
    const exits: Array<number | null> = [];
    t.onLine((l) => lines.push(l));
    t.onExit((c) => exits.push(c));
    b.events().line("{}");
    b.events().exit(3);
    expect(lines).toEqual(["{}"]);
    expect(exits).toEqual([3]);
  });
});
