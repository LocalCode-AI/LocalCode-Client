// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { permissionKeyApplies } from "./Permission";
import { pickerKey } from "./Picker";

const key = (k: string, target: EventTarget) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  Object.defineProperty(e, "target", { value: target });
  return e;
};

afterEach(() => { document.body.innerHTML = ""; });

describe("permission keys", () => {
  it("answer from the page itself", () => {
    expect(permissionKeyApplies(key("Enter", document.body))).toBe(true);
  });

  it("leave an open picker or row menu alone", () => {
    document.body.innerHTML = `<div class="picker" role="listbox" tabindex="-1"><div role="option">Build</div></div><div class="row-menu" role="menu"><span id="m">x</span></div>`;
    const list = document.querySelector<HTMLElement>(".picker")!;
    list.focus();
    expect(permissionKeyApplies(key("Escape", list))).toBe(false);
    expect(permissionKeyApplies(key("Enter", document.querySelector("[role=option]")!))).toBe(false);
    expect(permissionKeyApplies(key("Enter", document.getElementById("m")!))).toBe(false);
  });

  it("leave the composer alone while it has text", () => {
    document.body.innerHTML = `<textarea></textarea>`;
    const ta = document.querySelector("textarea")!;
    ta.focus();
    expect(permissionKeyApplies(key("Enter", ta))).toBe(true);
    ta.value = "half a thought";
    expect(permissionKeyApplies(key("Enter", ta))).toBe(false);
  });

  it("skip events someone already handled", () => {
    const e = key("Enter", document.body);
    e.preventDefault();
    expect(permissionKeyApplies(e)).toBe(false);
  });
});

describe("pickerKey", () => {
  it("ignores an event that was already handled", () => {
    const pick = vi.fn();
    const e = key("Enter", document.body);
    e.preventDefault();
    expect(pickerKey(e, 3, 0, () => {}, pick, () => {})).toBe(false);
    expect(pick).not.toHaveBeenCalled();
  });

  it("picks on Enter", () => {
    const pick = vi.fn();
    expect(pickerKey(key("Enter", document.body), 3, 0, () => {}, pick, () => {})).toBe(true);
    expect(pick).toHaveBeenCalled();
  });
});
