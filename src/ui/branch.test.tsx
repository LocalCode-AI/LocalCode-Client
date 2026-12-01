// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary } from "../acp/types";

// A fake agent for the branch calls: each test says how a method answers.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const calls: Array<{ method: string; params: any }> = [];
const fake = {
  request: vi.fn(async (method: string, params?: any) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (!h) throw { code: -32601, message: `Method not found: ${method}` };
    return h(params);
  }),
};
vi.mock("../state/app", async (importOriginal) => ({ ...(await importOriginal<typeof import("../state/app")>()), agentClient: () => fake }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const wt = await import("../state/worktree");
const { ChatView } = await import("./ChatView");

let root: HTMLDivElement;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  calls.length = 0;
  for (const k of Object.keys(handlers)) delete handlers[k];
  wt.worktrees.value = new Map();
  wt.branchWanted.value = new Set();
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const show = async (chat: ChatSummary) => {
  app.chats.value = [chat];
  ui.setAreaValue("code");
  app.activeId.value = chat.id;
  await act(() => { render(<ChatView />, root); });
  await flush();
};
const click = (el: Element | null) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const menuItems = () => [...root.querySelectorAll(".branch-menu [role=menuitem]")].map((b) => b.textContent);

const project: ChatSummary = { id: "p1", title: "New chat", cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1 };
const onBranch: ChatSummary = {
  id: "p2", title: "Fix the loader", cwd: "C:\\home\\.localcode\\worktrees\\fix-ab12cd\\api", mode: "build", kind: "code", updatedAt: 1,
  worktree: { branch: "localcode/fix-the-loader", base: "main", project: "C:\\work\\api" },
};
const status = { available: true, cwd: onBranch.cwd, worktree: { ...onBranch.worktree!, path: onBranch.cwd, exists: true, changed: 2, ahead: 0 } };

describe("Separate branch in a new project chat", () => {
  it("is offered in a git repository and remembers the choice for the first message", async () => {
    handlers["_localcode/worktree/status"] = () => ({ available: true, cwd: project.cwd });
    await show(project);
    expect(calls[0]).toEqual({ method: "_localcode/worktree/status", params: { sessionId: "p1" } });
    const sw = root.querySelector<HTMLButtonElement>(".empty-branch [role=switch]")!;
    expect(root.querySelector(".empty-branch-label")!.textContent).toBe("Separate branch");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(wt.branchWanted.value.has("p1")).toBe(true);
  });

  it("is not offered outside a git repository", async () => {
    handlers["_localcode/worktree/status"] = () => ({ available: false, reason: "This folder is not a git repository.", cwd: project.cwd });
    await show(project);
    expect(root.querySelector(".empty-branch")).toBeNull();
    // The examples are still there.
    expect(root.querySelectorAll(".empty-examples .example").length).toBe(3);
  });
});

describe("the branch in the header", () => {
  it("shows the branch beside the folder, and its menu asks before merging", async () => {
    handlers["_localcode/worktree/status"] = () => status;
    handlers["_localcode/worktree/merge"] = () => ({ ...status, merged: true, message: "Merged localcode/fix-the-loader into main." });
    await show(onBranch);
    const head = root.querySelector(".chat-head")!;
    expect(head.querySelector(".chat-head-folder")!.textContent).toBe("api");
    const badge = head.querySelector<HTMLButtonElement>(".branch-badge")!;
    expect(badge.textContent).toBe("localcode/fix-the-loader");
    expect(badge.title).toContain("from main");

    await click(badge);
    await flush();
    expect(menuItems()).toEqual(["Review changes", "Merge into main", "Keep branch", "Discard branch"]);
    await click(root.querySelector('.branch-menu [data-ask="merge"]'));
    expect(root.querySelector(".branch-menu .row-menu-ask")!.textContent).toBe("Merge into main?");
    // Enter alone never merges: the question starts on No.
    expect(document.activeElement?.textContent).toBe("No");
    await click([...root.querySelectorAll(".branch-menu [role=menuitem]")].find((b) => b.textContent === "Yes")!);
    await flush();
    expect(calls.filter((c) => c.method === "_localcode/worktree/merge")).toEqual([{ method: "_localcode/worktree/merge", params: { sessionId: "p2" } }]);
  });

  it("asks before discarding, and No goes back", async () => {
    handlers["_localcode/worktree/status"] = () => status;
    handlers["_localcode/worktree/discard"] = () => ({ available: true, cwd: "C:\\work\\api" });
    await show(onBranch);
    await click(root.querySelector(".branch-badge"));
    await flush();
    await click(root.querySelector('.branch-menu [data-ask="discard"]'));
    expect(root.querySelector(".branch-menu .row-menu-ask")!.textContent).toBe("Discard the changes?");
    await click([...root.querySelectorAll(".branch-menu [role=menuitem]")].find((b) => b.textContent === "No")!);
    expect(menuItems()).toContain("Discard branch");
    expect(calls.some((c) => c.method === "_localcode/worktree/discard")).toBe(false);
    await click(root.querySelector('.branch-menu [data-ask="discard"]'));
    await click([...root.querySelectorAll(".branch-menu [role=menuitem]")].find((b) => b.textContent === "Yes")!);
    await flush();
    expect(calls.some((c) => c.method === "_localcode/worktree/discard")).toBe(true);
    // Back in the project folder: no branch in the header.
    await flush();
    expect(root.querySelector(".branch-badge")).toBeNull();
  });

  it("holds merge, keep and discard while a turn runs", async () => {
    handlers["_localcode/worktree/status"] = () => status;
    await show(onBranch);
    app.chatState("p2").value = { ...app.chatState("p2").value, running: true };
    await click(root.querySelector(".branch-badge"));
    await flush();
    const disabled = [...root.querySelectorAll<HTMLButtonElement>(".branch-menu [role=menuitem]")].filter((b) => b.disabled).map((b) => b.textContent);
    expect(disabled).toEqual(["Merge into main", "Keep branch", "Discard branch"]);
    app.chatState("p2").value = { ...app.chatState("p2").value, running: false };
  });

  it("reviews the changes file by file", async () => {
    handlers["_localcode/worktree/status"] = () => status;
    handlers["_localcode/worktree/review"] = () => ({
      branch: "localcode/fix-the-loader", base: "main", truncated: false,
      files: [{ path: "src/a.ts", status: "modified", added: 1, removed: 1 }, { path: "new.ts", status: "added", added: 1, removed: 0 }],
      diff: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\ndiff --git a/new.ts b/new.ts\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1 @@\n+hello\n",
    });
    await show(onBranch);
    await click(root.querySelector(".branch-badge"));
    await flush();
    await click([...root.querySelectorAll(".branch-menu [role=menuitem]")].find((b) => b.textContent === "Review changes")!);
    await flush();
    const panel = root.querySelector(".branch-review")!;
    expect(panel.getAttribute("aria-label")).toBe("Changes on localcode/fix-the-loader");
    expect([...panel.querySelectorAll(".branch-path")].map((p) => p.textContent)).toEqual(["src/a.ts", "new.ts"]);
    expect(panel.querySelector(".branch-review-count")!.textContent).toBe("2 files, +2 -1");
    expect(panel.querySelector(".diff-line")).toBeNull();
    await click(panel.querySelector(".branch-file-row"));
    expect([...panel.querySelectorAll(".diff-line .diff-text")].map((t) => t.textContent)).toEqual(["old", "new"]);
    // Escape closes it.
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".branch-review")).toBeNull();
  });
});
