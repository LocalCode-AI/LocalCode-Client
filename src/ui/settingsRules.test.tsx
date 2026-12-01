// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The rules lookup asks the agent for files in the chat's folder; here it is watched.
const completeFiles = vi.fn(async () => [] as string[]);
vi.mock("../state/app", async (real) => ({ ...(await real<typeof import("../state/app")>()), completeFiles }));

const app = await import("../state/app");
const { Settings } = await import("./Settings");

let root: HTMLDivElement;
beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  app.settings.value = {
    groups: ["Agent"],
    settings: [{ id: "rules", group: "Agent", label: "project rules", hint: "LOCALCODE.md, sent with every task", kind: "action", value: "/init" }],
  };
  completeFiles.mockClear();
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.activeId.value = null;
});

const rulesText = () => root.textContent ?? "";

describe("project rules in Settings", () => {
  it("in a quick chat says to open a project chat, and looks for no files", async () => {
    app.chats.value = [{ id: "q", title: "Quick", cwd: "", mode: "build", kind: "chat", updatedAt: 1 }];
    app.activeId.value = "q";
    await act(async () => { render(<Settings />, root); });
    expect(rulesText()).toContain("Open a project chat to see its rules.");
    expect(rulesText()).not.toContain("Create with /init");
    expect(completeFiles).not.toHaveBeenCalled();
  });

  it("in a project chat looks in its folder (the control)", async () => {
    app.chats.value = [{ id: "c", title: "Code", cwd: "/p/api", mode: "build", updatedAt: 1 }];
    app.activeId.value = "c";
    await act(async () => { render(<Settings />, root); });
    await act(async () => { await Promise.resolve(); });
    expect(completeFiles).toHaveBeenCalledWith("/p/api", expect.any(String));
    expect(rulesText()).toContain("Create with /init");
  });
});
