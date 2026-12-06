// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HooksList, SettingView } from "../acp/types";

// The agent's answers; each test sets what `_localcode/hooks/list` returns.
const calls: Array<{ method: string; params: unknown }> = [];
let answer: () => unknown = () => LIST;
const fakeClient = { request: vi.fn(async (method: string, params?: unknown) => { calls.push({ method, params }); return answer(); }) };
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  agentClient: () => fakeClient,
  setSetting: vi.fn(async () => null),
  completeFiles: async () => [],
}));

const app = await import("../state/app");
const state = await import("../state/hooks");
const { Settings } = await import("./Settings");

const LIST: HooksList = {
  hooks: [
    { event: "postToolUse", match: "edit", run: "npx prettier --write {file}", name: "prettier", source: "user", active: true, timeoutS: 30 },
    { event: "stop", match: "", run: "say done", name: "say", source: "user", active: true, timeoutS: 30 },
    { event: "preToolUse", match: "", run: "node guard.js", name: "guard", source: "project", active: false, timeoutS: 30 },
  ],
  userFile: "C:\\Users\\me\\.localcode\\config.json",
  projectFile: "C:\\work\\app\\.localcode\\settings.json",
  projectTrusted: false,
  problems: [],
};

const HOOKS_ROW: SettingView = {
  id: "hooks", group: "Integrations", label: "hooks", kind: "action", value: "2 hooks",
  hint: "Your commands that run on agent events, set in the config file. Enter lists them",
};

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  calls.length = 0;
  answer = () => LIST;
  state.hooks.value = null;
  state.hooksError.value = null;
  app.chats.value = [
    { id: "c1", title: "app", cwd: "C:\\work\\app", mode: "build", updatedAt: 1 },
    { id: "q1", title: "quick", cwd: "", mode: "build", kind: "chat", updatedAt: 1 },
  ];
  app.activeId.value = "c1";
  app.settings.value = { groups: ["Integrations"], settings: [HOOKS_ROW] };
  app.page.value = "settings";
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const open = async () => {
  await act(async () => { render(<Settings />, root); });
  await goTo("Integrations");
  await flush();
};

/** Opens a section of the settings dialog by its name. */
const goTo = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>(".settings-tab")].find((x) => x.querySelector(".settings-tab-text > span")?.textContent === name);
  await act(() => { b?.click(); });
};

describe("hooks in settings", () => {
  it("shows a Hooks part under Integrations with the list and an Open file button", async () => {
    await open();
    expect($$(".set-sub-name").map((h) => h.textContent)).toEqual(["Hooks"]);
    const row = $('[data-setting="hooks"]');
    expect(row.querySelector(".set-label")!.textContent).toBe("Hooks");
    // The terminal's "Enter lists them" is not the app's.
    expect(row.querySelector(".set-hint")!.textContent).toBe("Your commands that run on agent events, set in the config file");
    const button = row.querySelector<HTMLButtonElement>(".set-control button")!;
    expect(button.textContent).toBe("Open file");
    expect(button.disabled).toBe(false);
    expect(button.title).toBe(LIST.userFile);
    expect(calls).toEqual([{ method: "_localcode/hooks/list", params: { cwd: "C:\\work\\app" } }]);
    const items = $$('ul[aria-label="Hooks"] li');
    expect(items.map((li) => li.querySelector(".hook-event")!.textContent)).toEqual(["postToolUse", "stop", "preToolUse"]);
    expect(items[0].querySelector(".set-path")!.getAttribute("title")).toBe("npx prettier --write {file}");
    expect(items[0].querySelector(".hook-meta")!.textContent).toBe("edit");
    // A turn event has no tools to name.
    expect(items[1].querySelector(".hook-meta")).toBeNull();
    // A folder that is not trusted lists its hooks, dimmed, and says why they do not run.
    expect(items[2].classList.contains("is-off")).toBe(true);
    expect(items[2].querySelector(".hook-meta")!.textContent).toBe("all tools, project, not trusted");
  });

  it("asks for the user's hooks only in a quick chat", async () => {
    app.activeId.value = "q1";
    await open();
    expect(calls[0]).toEqual({ method: "_localcode/hooks/list", params: {} });
  });

  it("says how to add one when there are none, and what was left out of the files", async () => {
    answer = () => ({ ...LIST, hooks: [], problems: ['config.json: unknown event "onSave"'] });
    await open();
    const notes = $$('[data-setting="hooks"] .set-list-none').map((p) => p.textContent);
    expect(notes).toEqual([
      'No hooks yet. Add them under "hooks" in config.json, or in .localcode/settings.json of a trusted project.',
      'Left out: config.json: unknown event "onSave"',
    ]);
  });

  it("an agent without hooks says to update, and the button waits for a file", async () => {
    answer = () => { throw new Error("Method not found: _localcode/hooks/list"); };
    await open();
    expect($('[data-setting="hooks"] .set-list-none').textContent).toBe("This agent version has no hooks. Update LocalCode.");
    expect($<HTMLButtonElement>('[data-setting="hooks"] .set-control button').disabled).toBe(true);
  });

  it("no text has a dash", async () => {
    await open();
    expect($('[data-setting="hooks"]').textContent).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("hookScope", () => {
  it("names the tools, or all tools for a tool event, or nothing for a turn event", () => {
    expect(state.hookScope({ event: "postToolUse", match: "edit, shell" })).toBe("edit, shell");
    expect(state.hookScope({ event: "preToolUse", match: "" })).toBe("all tools");
    expect(state.hookScope({ event: "stop", match: "" })).toBe("");
  });
});
