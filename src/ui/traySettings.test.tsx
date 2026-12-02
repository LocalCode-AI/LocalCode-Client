// @vitest-environment jsdom
// Settings > Desktop > Tray, and Ctrl+Q: closing the window hides LocalCode in the tray unless that
// is turned off; Ctrl+Q quits for real, the way the tray's Quit does (src-tauri/src/tray.rs).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ cmd: string; args: any }> = [];
let keep = true;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: any) => {
    calls.push({ cmd, args });
    if (cmd === "tray_get") return { keepRunning: keep };
    if (cmd === "tray_set") { keep = args.keepRunning; return { keepRunning: keep }; }
    return null;
  },
}));

(window as any).__TAURI_INTERNALS__ = {};
const { TraySettings, TRAY_WORDS } = await import("./TraySettings");
const { keepInTray } = await import("../state/tray");
const { shortcutOf } = await import("../keys");

let root: HTMLDivElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
beforeEach(async () => {
  calls.length = 0;
  keep = true;
  keepInTray.value = null;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(() => { render(<TraySettings />, root); });
  await flush();
});
afterEach(() => { render(null, root); root.remove(); });

const toggle = () => root.querySelector<HTMLButtonElement>('[aria-labelledby="set-tray"]')!;

describe("the tray setting", () => {
  it("is on by default and says what closing does", () => {
    expect(root.querySelector("#set-tray")!.textContent).toBe("Keep running in the tray when closed");
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector(".set-hint")!.textContent).toContain("Closing the window hides it");
  });

  it("turned off, closing quits as before", async () => {
    await act(() => toggle().click());
    await flush();
    expect(calls.filter((c) => c.cmd === "tray_set")).toEqual([{ cmd: "tray_set", args: { keepRunning: false } }]);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(root.querySelector(".set-hint")!.textContent).toBe("Closing the window quits LocalCode.");
  });

  it("is found by the settings search", () => {
    for (const q of ["tray", "background", "quit", "schließen"]) expect(TRAY_WORDS.test(q), q).toBe(true);
  });
});

describe("Ctrl+Q", () => {
  const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
  it("quits, Cmd+Q on a Mac", () => {
    expect(shortcutOf(press({ key: "q", ctrlKey: true }), false)).toBe("quit");
    expect(shortcutOf(press({ key: "q", metaKey: true }), true)).toBe("quit");
    // Not with Shift or Alt, and not a plain q.
    expect(shortcutOf(press({ key: "q", ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(shortcutOf(press({ key: "q" }), false)).toBeNull();
  });

  it("asks the shell to quit for real", async () => {
    const { installShortcuts } = await import("../keys");
    const off = installShortcuts();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "q", ctrlKey: true, bubbles: true, cancelable: true }));
    await flush();
    off();
    expect(calls.some((c) => c.cmd === "app_quit")).toBe(true);
  });
});
