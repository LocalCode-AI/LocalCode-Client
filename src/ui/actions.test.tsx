// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const openUrl = vi.fn(async (_url: string) => {});
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (url: string) => openUrl(url) }));
// Export must not pick the path in the webview: the dialog runs inside the Rust command.
const save = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (o: unknown) => save(o) }));
const invoke = vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: unknown) => invoke(cmd, args) }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const { copyText, exportChat } = await import("./actions");
const { copyLastAnswer } = await import("../keys");
const { Markdown, openLink } = await import("./Markdown");

const clipboard = (writeText: (t: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
const refuse = () => clipboard(() => Promise.reject(new DOMException("Document is not focused.", "NotAllowedError")));
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };

afterEach(() => {
  ui.statusNote.value = null;
  app.globalError.value = null;
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("copying", () => {
  it("reports whether the clipboard took the text", async () => {
    clipboard(() => Promise.resolve());
    expect(await copyText("x")).toBe(true);
    refuse();
    expect(await copyText("x")).toBe(false);
  });

  it("says so when the last answer could not be copied", async () => {
    refuse();
    app.activeId.value = "c";
    app.chatState("c").value = { items: [{ type: "assistant", id: "i0", text: "the answer", thought: "" }], running: false, mode: "build" };
    await copyLastAnswer();
    expect(ui.statusNote.value).toBe("Could not copy");
  });

  it("a code block says Could not copy instead of Copied", async () => {
    refuse();
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(() => { render(<Markdown text={"```\nnpm test\n```"} />, root); });
    const button = root.querySelector<HTMLButtonElement>(".md-copy")!;
    await act(() => { button.click(); });
    await flush();
    expect(button.textContent).toBe("Could not copy");
    render(null, root);
    root.remove();
  });
});

describe("links", () => {
  it("says so when the system could not open a link", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    openUrl.mockRejectedValueOnce(new Error("no handler"));
    openLink("https://example.com");
    await vi.waitFor(() => expect(ui.statusNote.value).toBe("Could not open the link"));
    expect(openUrl).toHaveBeenCalledWith("https://example.com");
  });
});

describe("export", () => {
  const PATH = "C:\\Users\\me\\Documents\\Fix the login.md";
  const inApp = () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    app.chats.value = [{ id: "e", title: "Fix the login", cwd: "/p", mode: "build", updatedAt: 0 }];
    app.activeId.value = "e";
    app.chatState("e").value = {
      items: [{ type: "user", id: "i0", text: "why" }, { type: "assistant", id: "i1", text: "because", thought: "" }], running: false, mode: "build",
    };
  };

  it("asks save_markdown, which runs the dialog itself, then says where", async () => {
    inApp();
    invoke.mockResolvedValueOnce(PATH);
    await exportChat();
    expect(invoke).toHaveBeenCalledWith("save_markdown", { defaultName: "Fix the login.md", contents: expect.stringContaining("## LocalCode\n\nbecause") });
    expect(save).not.toHaveBeenCalled();
    expect(ui.statusNote.value).toBe(`Saved to ${PATH}`);
  });

  it("shows the error when the file could not be written", async () => {
    inApp();
    invoke.mockRejectedValueOnce(`Could not save to ${PATH}: Access is denied. (os error 5)`);
    await exportChat();
    expect(app.globalError.value).toBe(`Could not save to ${PATH}: Access is denied. (os error 5)`);
    expect(ui.statusNote.value).toBeNull();
  });

  it("exports another chat than the open one when given its id (the sidebar's menu)", async () => {
    inApp();
    app.chats.value = [...app.chats.value, { id: "f", title: "Plan the release", cwd: "/q", mode: "build", updatedAt: 0 }];
    app.chatState("f").value = { items: [{ type: "user", id: "i0", text: "what ships" }], running: false, mode: "build" };
    invoke.mockResolvedValueOnce(null);
    await exportChat("f");
    expect(invoke).toHaveBeenLastCalledWith("save_markdown", { defaultName: "Plan the release.md", contents: expect.stringContaining("## You\n\nwhat ships") });
    expect(app.activeId.value).toBe("e");
  });

  it("says nothing when the dialog is cancelled", async () => {
    inApp();
    invoke.mockResolvedValueOnce(null);
    await exportChat();
    expect(ui.statusNote.value).toBeNull();
    expect(app.globalError.value).toBeNull();
  });
});
