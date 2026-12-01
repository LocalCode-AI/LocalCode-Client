// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { escapeApplies, lastAnswer, shortcutOf } from "./keys";
import type { Item } from "./state/chat";

const press = (key: string, mods: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean } = {}, target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", {
    key, ctrlKey: mods.ctrl, metaKey: mods.meta, shiftKey: mods.shift, altKey: mods.alt, bubbles: true, cancelable: true,
  });
  Object.defineProperty(e, "target", { value: target });
  return e;
};

afterEach(() => { document.body.innerHTML = ""; });

describe("shortcutOf", () => {
  it("maps Ctrl shortcuts on Windows and Linux", () => {
    expect(shortcutOf(press("n", { ctrl: true }), false)).toBe("new-chat");
    expect(shortcutOf(press("k", { ctrl: true }), false)).toBe("palette");
    expect(shortcutOf(press(",", { ctrl: true }), false)).toBe("settings");
    expect(shortcutOf(press("b", { ctrl: true }), false)).toBe("sidebar");
    expect(shortcutOf(press("C", { ctrl: true, shift: true }), false)).toBe("copy-answer");
    // The Windows key is the system's.
    expect(shortcutOf(press("k", { meta: true }), false)).toBeNull();
  });

  it("maps Cmd shortcuts on a Mac and leaves Ctrl to the text field", () => {
    expect(shortcutOf(press("n", { meta: true }), true)).toBe("new-chat");
    expect(shortcutOf(press("k", { meta: true }), true)).toBe("palette");
    expect(shortcutOf(press(",", { meta: true }), true)).toBe("settings");
    expect(shortcutOf(press("b", { meta: true }), true)).toBe("sidebar");
    expect(shortcutOf(press("C", { meta: true, shift: true }), true)).toBe("copy-answer");
    // Ctrl+N, B, K are next line, back a character and kill line in Cocoa text fields.
    for (const k of ["n", "b", "k", ","]) expect(shortcutOf(press(k, { ctrl: true }), true)).toBeNull();
    expect(shortcutOf(press("C", { ctrl: true, shift: true }), true)).toBeNull();
  });

  it("needs the exact modifiers", () => {
    expect(shortcutOf(press("n"), false)).toBeNull();
    expect(shortcutOf(press("c", { ctrl: true }), false)).toBeNull();
    expect(shortcutOf(press("k", { ctrl: true, alt: true }), false)).toBeNull();
    expect(shortcutOf(press("n", { ctrl: true, shift: true }), false)).toBeNull();
    expect(shortcutOf(press("k", { ctrl: true, meta: true }), false)).toBeNull();
    expect(shortcutOf(press("k", { ctrl: true, meta: true }), true)).toBeNull();
  });
});

describe("escapeApplies", () => {
  it("applies on the page and in the composer", () => {
    expect(escapeApplies(press("Escape"))).toBe(true);
    document.body.innerHTML = `<textarea>half a thought</textarea>`;
    expect(escapeApplies(press("Escape", {}, document.querySelector("textarea")!))).toBe(true);
  });

  it("leaves fields, lists and menus their own Escape", () => {
    document.body.innerHTML = `<input id="i"><div class="picker" role="listbox"><div id="o" role="option">x</div></div><div class="row-menu" role="menu"><button id="m">x</button></div>`;
    for (const id of ["i", "o", "m"]) expect(escapeApplies(press("Escape", {}, document.getElementById(id)!))).toBe(false);
  });

  it("skips an Escape someone already handled", () => {
    const e = press("Escape");
    e.preventDefault();
    expect(escapeApplies(e)).toBe(false);
  });
});

describe("lastAnswer", () => {
  it("finds the newest assistant text", () => {
    const items: Item[] = [
      { type: "user", id: "i0", text: "q" },
      { type: "assistant", id: "i1", text: "first", thought: "" },
      { type: "assistant", id: "i2", text: "  ", thought: "only thinking" },
      { type: "notice", id: "i3", text: "n", tone: "info" },
    ];
    expect(lastAnswer(items)).toBe("first");
    expect(lastAnswer([])).toBeNull();
  });
});
