// @vitest-environment jsdom
// Settings > Desktop > Quick entry: the shortcut is recorded from the keys you press in this window
// (nothing is read outside it), the shell decides whether it may be one, and a refusal says why.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ cmd: string; args: any }> = [];
let state = { shortcut: "Ctrl+Alt+Space", enabled: true, closeOnBlur: true, active: true, error: null as string | null, offByEnv: false };
let refuse: string | null = null;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: any) => {
    calls.push({ cmd, args });
    if (cmd === "quick_get") return state;
    if (cmd === "quick_set") {
      if (refuse) throw refuse;
      state = { ...state, ...args, active: args.enabled };
      return state;
    }
    return null;
  },
}));

(window as any).__TAURI_INTERNALS__ = {};
const { QuickEntrySettings, QUICK_WORDS } = await import("./QuickEntrySettings");
const { quickPrefs, shortcutFromKey } = await import("../state/quickPrefs");

let root: HTMLDivElement;
beforeEach(async () => {
  calls.length = 0;
  refuse = null;
  state = { shortcut: "Ctrl+Alt+Space", enabled: true, closeOnBlur: true, active: true, error: null, offByEnv: false };
  quickPrefs.value = null;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(<QuickEntrySettings />, root); await new Promise((r) => setTimeout(r, 0)); });
});
afterEach(() => { render(null, root); root.remove(); });

const recorder = () => root.querySelector<HTMLButtonElement>(".quick-record")!;
const press = (init: KeyboardEventInit) => act(async () => {
  recorder().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  await new Promise((r) => setTimeout(r, 0));
});
const sets = () => calls.filter((c) => c.cmd === "quick_set").map((c) => c.args);

describe("quick entry settings", () => {
  it("show the shortcut and its switches as the shell has them", () => {
    expect(root.querySelector(".set-sub-name")!.textContent).toBe("Quick entry");
    expect(recorder().textContent).toBe("Ctrl+Alt+Space");
    expect(root.querySelector('[aria-labelledby="set-quick"]')!.getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector('[aria-labelledby="set-quick-blur"]')!.getAttribute("aria-checked")).toBe("true");
    // The default needs no Reset.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Reset")).toBe(false);
  });

  it("records a new shortcut from the keys pressed, by their place on the keyboard", async () => {
    await act(() => recorder().click());
    expect(recorder().textContent).toBe("Press keys");
    // Modifiers alone are not a shortcut yet.
    await press({ key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(sets()).toEqual([]);
    // A German layout's "Z" sits where the system's KeyY is: what is registered is the place.
    await press({ key: "z", code: "KeyY", ctrlKey: true, shiftKey: true });
    expect(sets()).toEqual([{ shortcut: "Ctrl+Shift+Y", enabled: true, closeOnBlur: true }]);
    expect(recorder().textContent).toBe("Ctrl+Shift+Y");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Reset")).toBe(true);
  });

  it("keeps the shortcut it has on Esc, and Esc does not reach the dialog", async () => {
    const outer = vi.fn();
    root.addEventListener("keydown", outer);
    await act(() => recorder().click());
    await press({ key: "Escape", code: "Escape" });
    expect(sets()).toEqual([]);
    expect(recorder().textContent).toBe("Ctrl+Alt+Space");
    expect(outer).not.toHaveBeenCalled();
  });

  it("says why when the shell refuses a shortcut, and keeps the old one", async () => {
    refuse = "Ctrl+Alt+K is already used by another app. Pick another shortcut.";
    await act(() => recorder().click());
    await press({ key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    expect(root.querySelector('.set-error[role="alert"]')!.textContent).toBe(refuse);
    expect(recorder().textContent).toBe("Ctrl+Alt+Space");
  });

  it("turns quick entry and closing on blur off and on", async () => {
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-labelledby="set-quick"]')!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(sets()[0]).toEqual({ shortcut: "Ctrl+Alt+Space", enabled: false, closeOnBlur: true });
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-labelledby="set-quick-blur"]')!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(sets()[1]).toEqual({ shortcut: "Ctrl+Alt+Space", enabled: false, closeOnBlur: false });
  });

  it("says when another app had the shortcut at start", async () => {
    render(null, root);
    state = { ...state, active: false, error: "Ctrl+Alt+Space is already used by another app. Pick another shortcut." };
    quickPrefs.value = null;
    await act(async () => { render(<QuickEntrySettings />, root); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector(".set-error")!.textContent).toBe("Ctrl+Alt+Space is already used by another app. Pick another shortcut.");
  });

  it("opens the window to try it", async () => {
    await act(() => [...root.querySelectorAll("button")].find((b) => b.textContent === "Open quick entry")!.click());
    expect(calls.some((c) => c.cmd === "quick_show")).toBe(true);
  });

  it("is found by the settings search", () => {
    for (const q of ["quick", "shortcut", "Tastenkürzel", "hotkey", "tray"]) expect(QUICK_WORDS.test(q), q).toBe(true);
    expect(QUICK_WORDS.test("theme")).toBe(false);
  });
});

describe("a key press as a shortcut", () => {
  const k = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) =>
    shortcutFromKey({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  it("is written the shell's way", () => {
    expect(k("Space", { ctrlKey: true, altKey: true })).toBe("Ctrl+Alt+Space");
    expect(k("Digit1", { altKey: true, metaKey: true })).toBe("Alt+Super+1");
    expect(k("F9", { ctrlKey: true })).toBe("Ctrl+F9");
    expect(k("Period", { ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+Period");
    expect(k("ShiftLeft", { shiftKey: true })).toBeNull();
    expect(k("")).toBeNull();
    // Keys the shell does not take are passed on as they are; it answers with why.
    expect(k("Escape", { ctrlKey: true })).toBe("Ctrl+Escape");
  });
});
