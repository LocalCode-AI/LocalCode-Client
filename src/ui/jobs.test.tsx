// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary, JobView } from "../acp/types";

// A fake agent for the background calls: each test says how a method answers.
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
const jobs = await import("../state/jobs");
const { JobsBar, jobLabel, jobSentence, runtime } = await import("./JobsBar");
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
  jobs.chatJobs.value = new Map();
  jobs.dismissedJobs.value = new Set();
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
  vi.useRealTimers();
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const click = (el: Element | null) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const now = Date.now();
const dev: JobView = { id: "bg1", command: "npm run dev", cwd: "C:\\work\\api", startedAt: now - 134_000, state: "running" };
const watch: JobView = { id: "bg2", command: "npm run watch", cwd: "C:\\work\\api", startedAt: now - 20_000, endedAt: now - 8_000, state: "exited", exitCode: 1 };

const show = async (id = "p1") => {
  await act(() => { render(<JobsBar id={id} />, root); });
  await flush();
};

describe("background commands above the composer", () => {
  it("asks the agent for the chat's commands and shows nothing without any", async () => {
    handlers["_localcode/jobs/list"] = () => [];
    await show();
    expect(calls).toEqual([{ method: "_localcode/jobs/list", params: { sessionId: "p1" } }]);
    expect(root.querySelector(".jobs")).toBeNull();
  });

  it("shows nothing with an older agent that does not know the method", async () => {
    await show();
    expect(root.querySelector(".jobs")).toBeNull();
  });

  it("shows a chip per command: a live knot and the runtime while it runs, how it ended after", async () => {
    handlers["_localcode/jobs/list"] = () => [dev, watch];
    await show();
    const rows = [...root.querySelectorAll(".job")];
    expect(rows.map((r) => r.className)).toEqual(["job is-running", "job is-failed"]);
    expect(rows[0].querySelector(".job-command")!.textContent).toBe("npm run dev");
    expect(rows[0].querySelector(".job-time")!.textContent).toMatch(/^2m 1\ds$/);
    expect(rows[1].querySelector(".job-time")!.textContent).toBe("exit 1");
    expect(root.querySelector(".jobs")!.getAttribute("aria-label")).toBe("Background commands");
    expect(rows[0].querySelector(".job-quick")!.getAttribute("aria-label")).toBe("Stop npm run dev");
    expect(rows[1].querySelector(".job-quick")!.getAttribute("aria-label")).toBe("Dismiss npm run watch");
  });

  it("opens to the newest output and stops the command", async () => {
    handlers["_localcode/jobs/list"] = () => [dev];
    handlers["_localcode/jobs/output"] = () => ({ job: dev, output: "VITE ready in 300 ms\n  Local: http://localhost:5173/" });
    handlers["_localcode/jobs/stop"] = () => ({ ...dev, state: "stopped", endedAt: Date.now() });
    await show();
    const chip = root.querySelector(".job-chip")!;
    await click(chip);
    await flush();
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(calls).toContainEqual({ method: "_localcode/jobs/output", params: { sessionId: "p1", id: "bg1" } });
    expect(root.querySelector(".job-output")!.textContent).toContain("Local: http://localhost:5173/");
    expect(root.querySelector(".job-state")!.textContent).toMatch(/^Running for 2m/);

    await click(root.querySelector(".job-stop"));
    await flush();
    expect(calls).toContainEqual({ method: "_localcode/jobs/stop", params: { sessionId: "p1", id: "bg1" } });
    expect(root.querySelector(".job")!.className).toContain("is-ended");
    expect(root.querySelector(".job-time")!.textContent).toBe("stopped");
    expect(root.querySelector(".job-stop")).toBeNull();
  });

  it("reads the output again while an open command runs", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let n = 0;
    handlers["_localcode/jobs/list"] = () => [dev];
    handlers["_localcode/jobs/output"] = () => ({ job: dev, output: `line ${++n}` });
    await show();
    await click(root.querySelector(".job-chip"));
    await flush();
    expect(root.querySelector(".job-output")!.textContent).toBe("line 1");
    await act(() => { vi.advanceTimersByTime(jobs.OUTPUT_POLL_MS); });
    await flush();
    expect(root.querySelector(".job-output")!.textContent).toBe("line 2");
  });

  it("follows the agent's word when the list changes, and puts a finished one away on Dismiss", async () => {
    handlers["_localcode/jobs/list"] = () => [];
    await show();
    await act(() => { jobs.applyJobsChanged({ sessionId: "p1", jobs: [watch] }); });
    expect(root.querySelectorAll(".job")).toHaveLength(1);
    // Another chat's news, and news that is not a list of commands, change nothing here.
    await act(() => { jobs.applyJobsChanged({ sessionId: "p2", jobs: [dev] }); });
    await act(() => { jobs.applyJobsChanged({ sessionId: "p1", jobs: "nope" }); });
    await act(() => { jobs.applyJobsChanged({ sessionId: "p1", jobs: [watch, { id: 3 }] }); });
    expect(root.querySelectorAll(".job")).toHaveLength(1);
    await click(root.querySelector(".job-quick"));
    await flush();
    expect(jobs.visibleJobs("p1")).toEqual([]);
    expect(root.querySelector(".job")).toBeNull();
  });

  it("forgets every command when the agent stops: it took them along", async () => {
    jobs.chatJobs.value = new Map([["p1", [dev]]]);
    jobs.dismissedJobs.value = new Set(["p1:bg2"]);
    const was = app.agentStatus.value;
    app.agentStatus.value = { running: false, error: "gone" };
    expect(jobs.chatJobs.value.size).toBe(0);
    expect(jobs.dismissedJobs.value.size).toBe(0);
    app.agentStatus.value = was;
  });

  it("sits above the composer of a project chat, not in a quick chat", async () => {
    handlers["_localcode/jobs/list"] = () => [dev];
    const project: ChatSummary = { id: "p1", title: "Dev server", cwd: "C:\\work\\api", mode: "build", kind: "code", updatedAt: 1 };
    const quick: ChatSummary = { id: "q1", title: "Question", cwd: "", mode: "build", kind: "chat", updatedAt: 1 };
    app.chats.value = [project, quick];
    ui.setAreaValue("code");
    app.activeId.value = "p1";
    await act(() => { render(<ChatView />, root); });
    await flush();
    const wrap = root.querySelector(".jobs-wrap")!;
    expect(wrap).not.toBeNull();
    expect(wrap.nextElementSibling?.classList.contains("composer-wrap")).toBe(true);
    ui.setAreaValue("chat");
    await act(() => { app.activeId.value = "q1"; });
    await flush();
    expect(root.querySelector(".jobs-wrap")).toBeNull();
  });
});

describe("words", () => {
  it("say how long it ran and how it ended", () => {
    expect(runtime(3_400)).toBe("3s");
    expect(runtime(134_000)).toBe("2m 14s");
    expect(runtime(3_900_000)).toBe("1h 05m");
    expect(jobLabel(watch, now)).toBe("exit 1");
    expect(jobLabel({ ...watch, exitCode: 0 }, now)).toBe("done");
    expect(jobSentence(watch, now)).toBe("Exited with code 1 after 12s");
    expect(jobSentence({ ...dev, state: "stopped", endedAt: dev.startedAt + 3_000 }, now)).toBe("Stopped after 3s");
  });
});
