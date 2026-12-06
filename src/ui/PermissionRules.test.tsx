// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionOption, SettingView } from "../acp/types";
import type { Item } from "../state/chat";

// Saving goes to the agent; here it is watched, and the agent's answer is played back.
const setSetting = vi.fn(async (_id: string, _value: unknown) => null as string | null);
const answerPermission = vi.fn();
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  setSetting: (id: string, value: unknown) => setSetting(id, value),
  answerPermission: (optionId: string) => answerPermission(optionId),
  completeFiles: async () => [],
}));

const app = await import("../state/app");
const ui = await import("../state/ui");
const { Settings } = await import("./Settings");
const { Permission } = await import("./Permission");
const { withRule, withoutRule } = await import("./PermissionRules");

const RULES = { allow: ["shell(npm test)"], ask: ["git"], deny: ["shell(rm -rf:*)"] };
const rulesRow = (extra: Partial<SettingView> = {}): SettingView => ({
  id: "permissions", group: "Agent", label: "permission rules", kind: "action", value: "3 rules",
  hint: "Allow, ask or deny by tool and command, like shell(npm test). Enter lists them", rules: RULES, ...extra,
});
const payload = (row: SettingView) => ({
  groups: ["Agent"],
  settings: [
    { id: "trusted", group: "Agent", label: "trusted folders", kind: "action" as const, value: "none", hint: "", list: [] },
    row,
  ],
});

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const open = async () => { await act(async () => { render(<Settings />, root); }); await goTo("Permissions"); };
const type = async (text: string) => {
  const input = $<HTMLInputElement>('[aria-label="New rule"]');
  input.value = text;
  await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
  return input;
};

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  app.settings.value = payload(rulesRow());
  app.page.value = "settings";
  setSetting.mockClear();
  answerPermission.mockClear();
});
afterEach(() => {
  render(null, root);
  root.remove();
  ui.focusSetting.value = null;
});

/** Opens a section of the settings dialog by its name. */
const goTo = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>(".settings-tab")].find((x) => x.querySelector(".settings-tab-text > span")?.textContent === name);
  await act(() => { b?.click(); });
};

describe("Settings > Permissions > Rules", () => {
  it("is a row named Rules in Permissions, before the trusted folders, with the kind and the rule", async () => {
    await open();
    const row = $('[aria-label="Rules"] [data-setting="permissions"]');
    expect(row).not.toBeNull();
    expect(row.querySelector(".set-label")!.textContent).toBe("Rules");
    expect(row.querySelector(".set-hint")!.textContent).toBe("Allow, ask or deny by tool and command");
    expect($$(".settings-scroll [data-setting]").map((r) => r.dataset.setting)).toEqual(["permissions", "trusted"]);
    // In the order the agent checks them: deny, ask, allow.
    expect($$('[aria-label="Permission rules"] li').map((li) => li.textContent)).toEqual(["Denyshell(rm -rf:*)", "Askgit", "Allowshell(npm test)"]);
  });

  it("removes a rule with its button", async () => {
    await open();
    await act(async () => { $('[aria-label="Remove ask rule git"]').click(); });
    expect(setSetting).toHaveBeenCalledWith("permissions", { ...RULES, ask: [] });
  });

  it("adds a rule of the picked kind with Enter, and empties the field", async () => {
    await open();
    await act(() => { $$(".set-rule-add .segment").find((b) => b.textContent === "Deny")!.click(); });
    const input = await type("  web ");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(setSetting).toHaveBeenCalledWith("permissions", { ...RULES, deny: ["shell(rm -rf:*)", "web"] });
    expect($<HTMLInputElement>('[aria-label="New rule"]').value).toBe("");
  });

  it("keeps the text and shows the agent's refusal under the row", async () => {
    setSetting.mockResolvedValueOnce('"git" takes no pattern.');
    await open();
    await type("git(main)");
    await act(async () => {
      $$(".set-rule-add button").find((b) => b.textContent === "Add")!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect($('[data-setting="permissions"] .set-error').textContent).toBe('"git" takes no pattern.');
    expect($<HTMLInputElement>('[aria-label="New rule"]').value).toBe("git(main)");
  });

  it("Add waits for text", async () => {
    await open();
    const add = $$(".set-rule-add button").find((b) => b.textContent === "Add") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await type("run_tests");
    expect(add.disabled).toBe(false);
  });

  it("says how it works when there are none", async () => {
    app.settings.value = payload(rulesRow({ rules: { allow: [], ask: [], deny: [] }, value: "none" }));
    await open();
    expect($('[data-setting="permissions"] .set-list-none').textContent).toBe("No rules yet. Deny comes first, then ask, then allow.");
  });

  it("an agent that sends no rules shows only the count", async () => {
    app.settings.value = payload(rulesRow({ rules: undefined }));
    await open();
    expect($('[data-setting="permissions"] .set-value').textContent).toBe("3 rules");
    expect(root.querySelector(".set-rule-add")).toBeNull();
  });
});

describe("rule set helpers", () => {
  it("move a rule between kinds and take one out", () => {
    expect(withRule(RULES, "allow", "git")).toEqual({ allow: ["shell(npm test)", "git"], ask: [], deny: ["shell(rm -rf:*)"] });
    expect(withoutRule(RULES, "deny", "shell(rm -rf:*)")).toEqual({ ...RULES, deny: [] });
  });
});

describe("the permission card's rule option", () => {
  const OPTIONS: PermissionOption[] = [
    { optionId: "allow", name: "Allow", kind: "allow_once" },
    { optionId: "rule", name: "Always allow npm test", kind: "allow_always" },
    { optionId: "always", name: "Always in this folder", kind: "allow_always" },
    { optionId: "deny", name: "Deny", kind: "reject_once" },
  ];

  it("names the command next to the folder, and answers with its own id", async () => {
    type ToolItem = Extract<Item, { type: "tool" }>;
    const item: ToolItem = { type: "tool", id: "t1", title: "Run npm test", kind: "execute", status: "pending", output: "" };
    app.activeId.value = "c";
    app.chatState("c").value = { items: [item], running: true, mode: "build", permission: { toolCallId: "t1", options: OPTIONS } };
    await act(() => { render(<Permission item={item} />, root); });
    const labels = $$(".permission-actions button").map((b) => b.textContent);
    expect(labels).toEqual(["AllowEnter", "Always allow npm test", "Always allow in this folder", "DenyEsc"]);
    await act(() => { $$(".permission-actions button")[1].click(); });
    expect(answerPermission).toHaveBeenCalledWith("rule");
    app.chatState("c").value = { items: [], running: false, mode: "build" };
  });
});
