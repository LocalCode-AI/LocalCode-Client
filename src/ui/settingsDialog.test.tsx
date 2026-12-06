// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingView } from "../acp/types";

// Saving goes to the agent; here it is watched.
const setSetting = vi.fn(async () => null as string | null);
vi.mock("../state/app", async (real) => ({ ...(await real<typeof import("../state/app")>()), setSetting, completeFiles: async () => [] }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const { Settings } = await import("./Settings");

const s = (id: string, group: string, label: string, extra: Partial<SettingView> = {}): SettingView => ({ id, group, label, hint: "", kind: "toggle", value: "on", on: true, ...extra });
const PAYLOAD = {
  groups: ["Model and server", "Agent", "Interface"],
  settings: [
    s("provider", "Model and server", "server", { kind: "choice", choices: ["lmstudio", "ollama"], value: "LM Studio", raw: "lmstudio", hint: "Which app runs the model" }),
    s("temperature", "Model and server", "temperature", { kind: "number", value: "0.2", raw: 0.2, min: 0, max: 1.5, step: 0.1 }),
    s("dangerous", "Agent", "dangerous commands", { kind: "choice", choices: ["ask", "allow"], value: "Ask", raw: "ask", hint: "rm -rf, force push and the like" }),
    s("hub", "Agent", "Talk to other agents"),
    s("animations", "Interface", "animations", { hint: "Fades, glows and smooth scrolling" }),
    s("mouse", "Interface", "mouse"),
    s("bell", "Interface", "bell", { hint: "Ring the terminal bell" }),
    s("theme", "Interface", "theme", { kind: "choice", choices: ["dark", "light", "contrast"], value: "dark", raw: "dark", hint: "Colours of the terminal" }),
  ],
};

let root: HTMLDivElement;
let opener: HTMLButtonElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const key = (el: Element, k: string, extra: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra });
  el.dispatchEvent(e);
  return e;
};
const open = async () => { await act(async () => { render(<Settings />, root); }); };
const tabName = (b: HTMLElement) => b.querySelector(".settings-tab-text > span")?.textContent;
const tab = (name: string) => $$(".settings-tab").find((b) => tabName(b) === name)!;
const typeSearch = async (text: string) => {
  const input = $<HTMLInputElement>(".settings-search input");
  input.value = text;
  await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const subNames = () => $$(".set-sub-name").map((h) => h.textContent);

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  opener = document.createElement("button");
  document.body.appendChild(opener);
  opener.focus();
  root = document.createElement("div");
  document.body.appendChild(root);
  app.settings.value = PAYLOAD;
  app.page.value = "settings";
  setSetting.mockClear();
});
afterEach(async () => {
  // Back to the first section, so each test starts where a first open does.
  const first = $$(".settings-tab").find((b) => tabName(b) === "Overview");
  if (first) await act(() => { first.click(); });
  render(null, root);
  root.remove();
  opener.remove();
  ui.focusSetting.value = null;
});

describe("the settings dialog", () => {
  it("is a modal dialog named by its title, with the search focused", async () => {
    await open();
    const dialog = $('[role="dialog"]');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Settings");
    expect(document.activeElement).toBe($(".settings-search input"));
  });

  it("opens on the overview, lists the sections by what they hold with where each stands, and shows one at a time", async () => {
    await open();
    expect($$(".settings-tab").map(tabName)).toEqual(["Overview", "Model", "Appearance", "Permissions", "Agent", "App"]);
    expect($$(".settings-tab").every((b) => b.querySelector("svg.icon"))).toBe(true);
    expect(tab("Overview").getAttribute("aria-current")).toBe("true");
    expect($(".settings-pane-title").textContent).toBe("Overview");
    expect($(".settings-pane-desc").textContent).toBe("What you change most, at a glance.");
    expect($$(".ov-card .ov-title").map((t) => t.textContent)).toContain("Model");
    // Each section says where it stands, under its name.
    expect(tab("Appearance").querySelector(".settings-tab-sum")?.textContent).toBeTruthy();

    await act(() => { tab("Model").click(); });
    expect($(".settings-pane-desc").textContent).toBe("Where your model runs, which one, and how it answers.");
    expect($$("[data-setting]").map((r) => r.dataset.setting)).toEqual(["provider", "temperature"]);

    await act(() => { tab("Agent").click(); });
    expect(tab("Agent").getAttribute("aria-current")).toBe("true");
    expect(tab("Model").hasAttribute("aria-current")).toBe(false);
    expect($(".settings-pane-title").textContent).toBe("Agent");
    expect($$("[data-setting]").map((r) => r.dataset.setting)).toEqual(["hub"]);
    // A switch slides the new section in.
    expect($(".settings-pane").classList.contains("is-moved")).toBe(true);
  });

  it("splits a section into titled parts", async () => {
    await open();
    await act(() => { tab("Model").click(); });
    expect(subNames()).toEqual(["Server", "Answers"]);
    await act(() => { tab("Permissions").click(); });
    expect(subNames()).toEqual(["Dangerous commands"]);
    expect($('[aria-label="Dangerous commands"] [data-setting="dangerous"]')).not.toBeNull();
  });

  it("leaves the terminal-only settings out", async () => {
    await act(async () => { render(<Settings />, root); });
    await act(() => { tab("Appearance").click(); });
    // The app's own look comes first; of the agent's settings only the desktop ones show.
    const rows = $$("[data-setting]").map((r) => r.dataset.setting);
    // The window's layout, then the theme.
    expect(rows.slice(0, 2)).toEqual(["layout", "theme"]);
    // The terminal's theme setting too: the app has its own themes (Appearance).
    expect(rows.filter((id) => id !== "layout" && id !== "theme" && id !== "snow" && id !== "customThemes")).toEqual(["animations"]);
    expect(rows.filter((id) => id === "theme")).toHaveLength(1);
  });

  it("keeps the controls working: a toggle saves through the agent", async () => {
    await open();
    await act(() => { tab("Agent").click(); });
    await act(() => { $('[data-setting="hub"] [role="switch"]').click(); });
    expect(setSetting).toHaveBeenCalledWith("hub", false);
  });

  it("shows the app's version and updates under App", async () => {
    await open();
    await act(() => { tab("App").click(); });
    expect($('[aria-label="About"] .set-row .set-label').textContent).toBe("LocalCode Desktop");
    expect($(".about-update")).not.toBeNull();
  });

  it("turns system notifications on and off under App, kept in the app, not the agent", async () => {
    const notify = await import("../state/notify");
    notify.setNotifications(true);
    await open();
    await act(() => { tab("App").click(); });
    expect(subNames()).toContain("Notifications");
    const sw = $('[data-setting="notifications"] [role="switch"]');
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect($('[data-setting="notifications"] .set-hint').textContent).toMatch(/never its messages/);
    await act(() => { sw.click(); });
    expect(notify.notificationsOn.value).toBe(false);
    expect(localStorage.getItem("localcode.notifications")).toBe("off");
    expect($('[data-setting="notifications"] [role="switch"]').getAttribute("aria-checked")).toBe("false");
    expect(setSetting).not.toHaveBeenCalled();
    notify.setNotifications(true);
  });

  it("finds the notifications switch in the search", async () => {
    await open();
    await typeSearch("notifications");
    expect($('[data-setting="notifications"]')).not.toBeNull();
    expect($(".settings-pane-desc").textContent).toBe("Matches from every section.");
  });

  it("searches every section and groups the matches under their section names", async () => {
    await open();
    await typeSearch("rm -rf");
    expect($(".settings-pane-title").textContent).toBe("Search");
    expect($$(".set-found-name").map((h) => h.textContent)).toEqual(["Permissions"]);
    expect($$("[data-setting]").map((r) => r.dataset.setting)).toEqual(["dangerous"]);
    // No section is marked while the matches come from all of them.
    expect(root.querySelector('.settings-tab[aria-current]')).toBeNull();

    await typeSearch("a");
    expect($$(".set-found-name").map((h) => h.textContent)).toEqual(["Model", "Appearance", "Permissions", "Agent", "App"]);

    await typeSearch("nothing like it");
    expect($(".settings-pane-desc").textContent).toBe('No settings match "nothing like it".');
    expect(root.querySelector("[data-setting]")).toBeNull();
  });

  it("clears the search on the first Escape and closes on the next", async () => {
    await open();
    await typeSearch("temp");
    const input = $<HTMLInputElement>(".settings-search input");
    await act(() => { key(input, "Escape"); });
    expect(input.value).toBe("");
    expect(app.page.value).toBe("settings");
    await act(() => { key(input, "Escape"); });
    expect(app.page.value).toBe("chat");
  });

  it("closes on Escape, on the scrim and on its close button", async () => {
    await open();
    await act(() => { key($(".settings-tab"), "Escape"); });
    expect(app.page.value).toBe("chat");
    app.page.value = "settings";
    await act(() => { $(".settings-scrim").click(); });
    expect(app.page.value).toBe("chat");
    app.page.value = "settings";
    await act(() => { $('button[aria-label="Close settings"]').click(); });
    expect(app.page.value).toBe("chat");
  });

  it("leaves Escape to a field that undoes its edit", async () => {
    await open();
    await act(() => { tab("Model").click(); });
    const field = $<HTMLInputElement>('[data-setting="temperature"] input');
    field.focus();
    await act(() => { key(field, "Escape"); });
    expect(app.page.value).toBe("settings");
  });

  it("keeps Tab inside the dialog", async () => {
    await open();
    const all = $$('[role="dialog"] button:not([disabled]), [role="dialog"] input, [role="dialog"] select');
    const first = all[0], last = all[all.length - 1];
    last.focus();
    let e: KeyboardEvent | undefined;
    await act(() => { e = key(last, "Tab"); });
    expect(e!.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    await act(() => { e = key(first, "Tab", { shiftKey: true }); });
    expect(document.activeElement).toBe(last);
  });

  it("pulls focus back in when it wanders out", async () => {
    await open();
    await act(() => { opener.focus(); });
    expect($('[role="dialog"]').contains(document.activeElement)).toBe(true);
  });

  it("gives the focus back to what opened it", async () => {
    await open();
    expect(document.activeElement).not.toBe(opener);
    await act(() => { render(<Settings leaving />, root); });
    expect(document.activeElement).toBe(opener);
  });

  it("walks the sections with the arrow keys", async () => {
    await open();
    tab("Overview").focus();
    await act(() => { key(tab("Overview"), "ArrowDown"); });
    expect(tab("Model").getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(tab("Model"));
    await act(() => { key(tab("Model"), "End"); });
    expect(tab("App").getAttribute("aria-current")).toBe("true");
  });

  it("opens on the section of a setting the palette asked for, and focuses it", async () => {
    ui.focusSetting.value = "dangerous";
    await open();
    await act(async () => { await Promise.resolve(); });
    expect($(".settings-pane-title").textContent).toBe("Permissions");
    expect(document.activeElement?.closest("[data-setting]")?.getAttribute("data-setting")).toBe("dangerous");
    expect(ui.focusSetting.value).toBeNull();
  });

  it("follows a setting the palette asks for while it is open", async () => {
    await open();
    await act(async () => { ui.focusSetting.value = "animations"; });
    await act(async () => { await Promise.resolve(); });
    expect($(".settings-pane-title").textContent).toBe("Appearance");
    expect(document.activeElement).toBe($('[data-setting="animations"] [role="switch"]'));
  });

  it("is only App, with a note, while the agent has not answered", async () => {
    app.settings.value = null;
    await open();
    expect($$(".settings-tab").map(tabName)).toEqual(["App"]);
    expect($(".settings-none").textContent).toBe("The agent's settings appear once it is running.");
    expect($('[aria-label="About"]')).not.toBeNull();
  });
});
