// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary, WorktreeView } from "../acp/types";

// A scripted agent behind a fake transport, as in app.test.ts.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const calls: Array<{ method: string; params: any }> = [];
let lineCb: (l: string) => void = () => {};
let session = 0;

vi.mock("../acp/transport", () => ({
  createTransport: () => ({
    send(line: string) {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      calls.push({ method: msg.method, params: msg.params });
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

Object.assign(handlers, {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] }),
  "_localcode/chats/list": () => [],
  "_localcode/settings/get": () => ({ groups: [], settings: [] }),
  "_localcode/models/list": () => ({ provider: "ollama", current: "m", models: ["m"] }),
  "_localcode/info": () => ({ version: "0.0.0", configPath: "", workspaceDir: "" }),
  "session/new": () => ({ sessionId: `s${++session}`, modes: { currentModeId: "build", availableModes: [] } }),
  "session/prompt": () => ({ stopReason: "end_turn" }),
});

const app = await import("./app");
const wt = await import("./worktree");
const { groupChats, projectOf } = await import("./group");
const { splitDiff } = await import("../ui/Branch");

const onBranch = (branch: string): WorktreeView => ({
  available: true, cwd: "/home/.localcode/worktrees/x/project",
  worktree: { branch, base: "main", path: "/home/.localcode/worktrees/x/project", project: "/project", exists: true, changed: 0, ahead: 0 },
});
const methods = () => calls.map((c) => c.method).filter((m) => m.startsWith("_localcode/worktree") || m === "session/prompt");
const errors = (id: string) => app.chatState(id).value.items.filter((i) => i.type === "notice" && i.tone === "error").map((i) => (i as { text: string }).text);

beforeAll(async () => { await app.start(); });
beforeEach(() => {
  calls.length = 0;
  handlers["_localcode/worktree/status"] = () => ({ available: true, cwd: "/project" });
  handlers["_localcode/worktree/create"] = (p) => onBranch(`localcode/${String(p.name).toLowerCase().replace(/\W+/g, "-")}`);
});

async function newChat(): Promise<string> {
  const id = (await app.newChat("/project"))!;
  await wt.loadWorktree(id);
  return id;
}

describe("a separate branch for a new chat", () => {
  it("is made before the first message goes out, named after it, and moves the chat there", async () => {
    const id = await newChat();
    expect(wt.worktrees.value.get(id)).toMatchObject({ available: true });
    wt.setBranchWanted(id, true);
    expect(await app.send("Fix the login")).toBe(true);
    expect(methods()).toEqual(["_localcode/worktree/status", "_localcode/worktree/create", "session/prompt"]);
    expect(calls.find((c) => c.method === "_localcode/worktree/create")!.params).toEqual({ sessionId: id, name: "Fix the login" });
    const chat = app.chats.value.find((c) => c.id === id)!;
    expect(chat.cwd).toBe("/home/.localcode/worktrees/x/project");
    expect(chat.worktree).toEqual({ branch: "localcode/fix-the-login", base: "main", project: "/project" });
    expect(wt.branchWanted.value.has(id)).toBe(false);
    // The next message goes out as usual.
    calls.length = 0;
    await app.send("and the tests");
    expect(methods()).toEqual(["session/prompt"]);
  });

  it("keeps the message back when the branch cannot be made", async () => {
    const id = await newChat();
    handlers["_localcode/worktree/create"] = () => { throw new Error("The repository has no commits yet."); };
    wt.setBranchWanted(id, true);
    calls.length = 0;
    expect(await app.send("Start")).toBe(false);
    expect(methods()).toEqual(["_localcode/worktree/create"]);
    expect(errors(id)).toEqual(["Could not start a separate branch: The repository has no commits yet."]);
    expect(app.chatState(id).value.items.some((i) => i.type === "user")).toBe(false);
    expect(app.chats.value.find((c) => c.id === id)!.worktree).toBeUndefined();
  });

  it("is not made when the switch is off", async () => {
    const id = await newChat();
    calls.length = 0;
    await app.send("Just here");
    expect(methods()).toEqual(["session/prompt"]);
  });

  it("is not offered by an agent that cannot say", async () => {
    delete handlers["_localcode/worktree/status"];
    const id = (await app.newChat("/project"))!;
    await wt.loadWorktree(id);
    expect(wt.worktrees.value.get(id)).toEqual({ available: false, cwd: "" });
  });
});

describe("branch actions", () => {
  it("discarding moves the chat back to its folder; a refusal shows in the chat", async () => {
    const id = await newChat();
    wt.setBranchWanted(id, true);
    await app.send("Try something");
    handlers["_localcode/worktree/discard"] = () => ({ available: true, cwd: "/project" });
    await wt.discardBranch(id);
    const chat = app.chats.value.find((c) => c.id === id)!;
    expect(chat.cwd).toBe("/project");
    expect(chat.worktree).toBeUndefined();

    handlers["_localcode/worktree/merge"] = () => { throw new Error("This chat does not work on a separate branch."); };
    await wt.mergeBranch(id);
    expect(errors(id)).toContain("This chat does not work on a separate branch.");
    expect(wt.branchBusy.value.has(id)).toBe(false);
  });

  it("merging keeps the branch in the header until it is kept or discarded", async () => {
    const id = await newChat();
    wt.setBranchWanted(id, true);
    await app.send("Merge me");
    handlers["_localcode/worktree/merge"] = () => ({ ...onBranch("localcode/merge-me"), merged: true, message: "Merged localcode/merge-me into main." });
    await wt.mergeBranch(id);
    expect(app.chats.value.find((c) => c.id === id)!.worktree?.branch).toBe("localcode/merge-me");
  });
});

describe("the sidebar and the review", () => {
  it("lists a chat on a branch under the project it came from", () => {
    const base = { mode: "build" as const, kind: "code" as const, updatedAt: 1 };
    const chats: ChatSummary[] = [
      { ...base, id: "a", title: "On a branch", cwd: "/w/x/project", worktree: { branch: "localcode/a", base: "main", project: "/project" } },
      { ...base, id: "b", title: "Here", cwd: "/project", updatedAt: 0 },
    ];
    expect(projectOf(chats[0])).toBe("/project");
    expect(groupChats(chats).map((g) => [g.key, g.chats.map((c) => c.id)])).toEqual([["/project", ["a", "b"]]]);
  });

  it("splits a unified diff by file, with line numbers", () => {
    const diff = [
      "diff --git a/a.txt b/a.txt", "index 1..2 100644", "--- a/a.txt", "+++ b/a.txt",
      "@@ -1,3 +1,3 @@ fn", " one", "-two", "+TWO", " three",
      "diff --git a/gone.txt b/gone.txt", "deleted file mode 100644", "--- a/gone.txt", "+++ /dev/null", "@@ -1 +0,0 @@", "-bye",
      "diff --git a/new.txt b/new.txt", "new file mode 100644", "--- /dev/null", "+++ b/new.txt", "@@ -0,0 +1 @@", "+hi",
    ].join("\n");
    const files = splitDiff(diff);
    expect([...files.keys()]).toEqual(["a.txt", "gone.txt", "new.txt"]);
    expect(files.get("a.txt")).toEqual([
      { kind: "hunk", text: "fn" },
      { kind: "same", old: 1, new: 1, text: "one" },
      { kind: "del", old: 2, text: "two" },
      { kind: "add", new: 2, text: "TWO" },
      { kind: "same", old: 3, new: 3, text: "three" },
    ]);
    // A change at the top of a file hides nothing above it, so it has no gap row.
    expect(files.get("gone.txt")).toEqual([{ kind: "del", old: 1, text: "bye" }]);
    expect(files.get("new.txt")).toEqual([{ kind: "add", new: 1, text: "hi" }]);
  });
});
