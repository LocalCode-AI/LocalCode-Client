// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobView } from "../acp/types";
import type { Item } from "../state/chat";

// A fake agent: each test says how a method answers.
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
const opened: string[] = [];
vi.mock("./Markdown", async (importOriginal) => ({ ...(await importOriginal<typeof import("./Markdown")>()), openLink: (u: string) => { opened.push(u); } }));

const app = await import("../state/app");
const jobs = await import("../state/jobs");
const pv = await import("../state/preview");
const { PreviewPanel, FRAME_SANDBOX, deviceFit } = await import("./Preview");
const { JobsBar } = await import("./JobsBar");
const { ToolRow } = await import("./ToolRow");
const { ShownChat } = await import("./shownChat");
const { shortcutOf } = await import("../keys");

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
  opened.length = 0;
  for (const k of Object.keys(handlers)) delete handlers[k];
  jobs.chatJobs.value = new Map();
  pv.closePreview();
  pv.previewSize.value = "wide";
  app.chats.value = [
    { id: "p1", title: "Site", cwd: "/work/site", mode: "build", kind: "code", updatedAt: 0 },
    { id: "q1", title: "Quick", cwd: "", mode: "build", kind: "chat", updatedAt: 0 },
  ];
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const click = (el: Element | null) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);

/** The panel as App draws it: whatever the preview shows now. */
function Host() {
  const v = pv.preview.value;
  return v ? <PreviewPanel view={v} leaving={false} onAnimationEnd={() => {}} /> : null;
}
const showPanel = async () => { await act(() => { render(<Host />, root); }); await flush(); };

const type = async (text: string) => {
  const input = $<HTMLInputElement>(".preview-address input")!;
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { $(".preview-address")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
};

describe("the preview panel", () => {
  it("shows an address of this computer in a sandboxed frame that cannot reach the app", async () => {
    await pv.openPreview({ kind: "address", url: "localhost:5173" });
    await showPanel();
    const frame = $<HTMLIFrameElement>("iframe.preview-frame")!;
    expect(frame.getAttribute("src")).toBe("http://localhost:5173/");
    // Scripts and forms as in a tab, nothing that reaches the window: no top navigation, no popups, no downloads.
    expect(frame.getAttribute("sandbox")).toBe(FRAME_SANDBOX);
    expect(FRAME_SANDBOX.split(" ").sort()).toEqual(["allow-forms", "allow-modals", "allow-same-origin", "allow-scripts"]);
    expect(FRAME_SANDBOX).not.toMatch(/top-navigation|popups|downloads|storage-access|presentation/);
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("title")).toBe("Preview: http://localhost:5173/");
    expect($<HTMLInputElement>(".preview-address input")!.value).toBe("http://localhost:5173/");
    expect($("aside.preview")!.getAttribute("aria-label")).toBe("Preview");
  });

  it("goes to a typed address, and refuses another computer's without leaving the page", async () => {
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/" });
    await showPanel();
    await type("https://example.com");
    expect($("#preview-problem")!.textContent).toBe("Only addresses on this computer open here: localhost, 127.0.0.1 or [::1].");
    expect($(".preview-address input")!.getAttribute("aria-invalid")).toBe("true");
    expect($("iframe")!.getAttribute("src")).toBe("http://localhost:5173/");
    await type("127.0.0.1:8000/docs");
    expect($("#preview-problem")).toBeNull();
    expect($("iframe")!.getAttribute("src")).toBe("http://127.0.0.1:8000/docs");
  });

  it("opens empty, ready for an address, with the dev servers that run to pick from", async () => {
    const dev: JobView = { id: "bg1", command: "npm run dev", cwd: "/work/site", startedAt: Date.now(), state: "running", urls: ["http://localhost:5173/"] };
    jobs.chatJobs.value = new Map([["p1", [dev]]]);
    pv.togglePreview();
    await showPanel();
    expect($("iframe")).toBeNull();
    expect(document.activeElement).toBe($(".preview-address input"));
    const pick = $(".preview-empty .example")!;
    expect(pick.textContent).toContain("http://localhost:5173/");
    await click(pick);
    await flush();
    expect($("iframe")!.getAttribute("src")).toBe("http://localhost:5173/");
    expect(pv.preview.value?.source).toEqual({ kind: "address", url: "http://localhost:5173/", job: { chatId: "p1", jobId: "bg1" } });
  });

  it("says when the command that served the page has stopped", async () => {
    jobs.chatJobs.value = new Map([["p1", [{ id: "bg1", command: "npm run dev", cwd: "/w", startedAt: 0, state: "running" }]]]);
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/", job: { chatId: "p1", jobId: "bg1" } });
    await showPanel();
    expect($(".preview-note")).toBeNull();
    await act(() => { jobs.chatJobs.value = new Map([["p1", [{ id: "bg1", command: "npm run dev", cwd: "/w", startedAt: 0, state: "stopped" }]]]); });
    expect($(".preview-note")!.textContent).toBe("The command that served this page has stopped.");
  });

  it("reloads the page, and opens it in the system browser", async () => {
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/" });
    await showPanel();
    const first = $("iframe");
    await click($("button[aria-label='Reload']"));
    expect($("iframe")).not.toBe(first);
    expect($("iframe")!.getAttribute("src")).toBe("http://localhost:5173/");
    await click($("button[aria-label='Open in your browser']"));
    expect(opened).toEqual(["http://localhost:5173/"]);
  });

  it("steps back and on through the frame's own pages only", async () => {
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/" });
    await showPanel();
    const back = $<HTMLButtonElement>("button[aria-label='Back']")!;
    const fwd = $<HTMLButtonElement>("button[aria-label='Forward']")!;
    expect(back.disabled).toBe(true);
    expect(fwd.disabled).toBe(true);
    // The frame went to another page (it shares the window's history).
    history.pushState(null, "", location.href);
    await act(() => { $("iframe")!.dispatchEvent(new Event("load")); });
    expect(back.disabled).toBe(false);
    const goBack = vi.spyOn(history, "back").mockImplementation(() => {});
    const goOn = vi.spyOn(history, "forward").mockImplementation(() => {});
    await click(back);
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(back.disabled).toBe(true);
    expect(fwd.disabled).toBe(false);
    await click(fwd);
    expect(goOn).toHaveBeenCalledTimes(1);
    // Never further back than the frame's first page.
    await click(back);
    await click(back);
    expect(goBack).toHaveBeenCalledTimes(2);
    goBack.mockRestore();
    goOn.mockRestore();
  });

  it("shows a phone or a tablet at its own width, scaled down to fit", async () => {
    expect(deviceFit("wide", 500, 800)).toBeNull();
    expect(deviceFit("phone", 500, 800)).toEqual({ width: 390, height: 768, scale: 1 });
    const t = deviceFit("tablet", 452, 800)!;
    expect(t.width).toBe(820);
    expect(t.scale).toBeCloseTo(420 / 820);
    expect(t.height).toBe(Math.round(768 / (420 / 820)));
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/" });
    await showPanel();
    await click($(".preview-size"));
    await click([...root.querySelectorAll("[role=option]")].find((o) => o.textContent?.includes("Phone"))!);
    expect($(".preview-stage")!.className).toContain("is-phone");
    expect(pv.previewSize.value).toBe("phone");
  });

  it("closes", async () => {
    await pv.openPreview({ kind: "address", url: "http://localhost:5173/" });
    await showPanel();
    await click($("button[aria-label='Close preview']"));
    expect(pv.preview.value).toBeNull();
    expect($("aside.preview")).toBeNull();
  });

  it("has its own shortcut", () => {
    const key = (k: string, shift: boolean) => shortcutOf(new KeyboardEvent("keydown", { key: k, ctrlKey: true, shiftKey: shift }), false);
    expect(key("P", true)).toBe("preview");
    expect(key("p", false)).toBeNull();
  });
});

describe("a file of the chat's folder", () => {
  it("asks the agent for it and shows the page it hands out", async () => {
    handlers["_localcode/preview/serve"] = () => ({ kind: "page", name: "index.html", url: "http://127.0.0.1:50123/0123456789abcdef0123456789abcdef/index.html" });
    await pv.openPreview({ kind: "file", chatId: "p1", path: "/work/site/index.html" });
    await showPanel();
    expect(calls).toEqual([{ method: "_localcode/preview/serve", params: { sessionId: "p1", path: "/work/site/index.html" } }]);
    expect($("iframe")!.getAttribute("src")).toBe("http://127.0.0.1:50123/0123456789abcdef0123456789abcdef/index.html");
    const input = $<HTMLInputElement>(".preview-address input")!;
    expect(input.value).toBe("index.html");
    expect(input.readOnly).toBe(true);
  });

  it("draws Markdown itself, no frame", async () => {
    handlers["_localcode/preview/serve"] = () => ({ kind: "markdown", name: "README.md", text: "# Notes\n\nSome *text*." });
    await pv.openPreview({ kind: "file", chatId: "p1", path: "README.md" });
    await showPanel();
    expect($("iframe")).toBeNull();
    expect($(".preview-doc h1")!.textContent).toBe("Notes");
    expect($(".preview-doc em")!.textContent).toBe("text");
  });

  it("says why when the agent refuses, and takes no address of another computer even from the agent", async () => {
    handlers["_localcode/preview/serve"] = () => { throw { code: -32002, message: "outside.html is not a file in this chat's folder." }; };
    await pv.openPreview({ kind: "file", chatId: "p1", path: "../outside.html" });
    await showPanel();
    expect($(".preview-note.is-error")!.textContent).toBe("outside.html is not a file in this chat's folder.");
    handlers["_localcode/preview/serve"] = () => ({ kind: "page", name: "x.html", url: "https://evil.example/x.html" });
    await act(async () => { await pv.openPreview({ kind: "file", chatId: "p1", path: "x.html" }); });
    await flush();
    expect($("iframe")).toBeNull();
    expect($(".preview-note.is-error")!.textContent).toBe("The agent sent no address to show.");
  });
});

describe("where the preview is offered", () => {
  const dev = (extra: Partial<JobView> = {}): JobView => ({ id: "bg1", command: "npm run dev", cwd: "/work/site", startedAt: Date.now(), state: "running", ...extra });
  const bar = async (list: JobView[]) => {
    handlers["_localcode/jobs/list"] = () => list;
    await act(() => { render(<JobsBar id="p1" />, root); });
    await flush();
  };

  it("beside a running command that printed an address of this computer", async () => {
    await bar([dev({ urls: ["http://localhost:5173/"] })]);
    const open = $(".job-preview")!;
    expect(open.textContent).toBe("Open preview");
    expect(open.getAttribute("title")).toBe("Open http://localhost:5173/ in the preview");
    await click(open);
    expect(pv.preview.value?.frame).toBe("http://localhost:5173/");
    expect(pv.preview.value?.source).toEqual({ kind: "address", url: "http://localhost:5173/", job: { chatId: "p1", jobId: "bg1" } });
  });

  it("not beside one without, one that ended, or one with only another computer's address", async () => {
    await bar([dev(), dev({ id: "bg2", state: "exited", exitCode: 0, urls: ["http://localhost:3000/"] }), dev({ id: "bg3", urls: ["http://example.com/"] })]);
    expect($(".job-preview")).toBeNull();
  });

  const step = (extra: Partial<Extract<Item, { type: "tool" }>> = {}): Extract<Item, { type: "tool" }> =>
    ({ type: "tool", id: "t1", title: "Write index.html", kind: "edit", status: "completed", output: "", path: "/work/site/index.html", ...extra });
  const row = async (item: Extract<Item, { type: "tool" }>, chat = "p1") => {
    await act(() => { render(<ShownChat.Provider value={chat}><ToolRow item={item} waiting={false} /></ShownChat.Provider>, root); });
  };

  it("on a finished step with a page, a picture or Markdown of a project chat", async () => {
    handlers["_localcode/preview/serve"] = () => ({ kind: "page", name: "index.html", url: "http://127.0.0.1:50123/0123456789abcdef0123456789abcdef/index.html" });
    await row(step());
    const open = $("button.step-preview")!;
    expect(open.getAttribute("aria-label")).toBe("Open in preview: /work/site/index.html");
    expect($(".step-tool")!.className).toContain("has-preview");
    await click(open);
    await flush();
    expect(calls).toContainEqual({ method: "_localcode/preview/serve", params: { sessionId: "p1", path: "/work/site/index.html" } });
    for (const p of ["/a/logo.svg", "/a/shot.PNG", "/a/README.md"]) {
      await row(step({ path: p }));
      expect($("button.step-preview"), p).not.toBeNull();
    }
  });

  it("not on code, unfinished steps, steps without a file, or in a quick chat", async () => {
    for (const s of [step({ path: "/a/app.ts" }), step({ status: "in_progress" }), step({ status: "failed" }), step({ path: undefined })]) {
      await row(s);
      expect($("button.step-preview")).toBeNull();
    }
    await row(step(), "q1");
    expect($("button.step-preview")).toBeNull();
  });
});
