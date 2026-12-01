// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { SettingView, SettingsPayload } from "../acp/types";
import { settings } from "../state/app";
import { Field, stepNumber } from "./Settings";

const temperature = (raw: number): SettingView => ({
  id: "temperature", group: "g", label: "temperature", hint: "h", kind: "number", step: 0.1, min: 0, max: 1.5, value: raw.toFixed(1), raw,
});
const payload = (raw: number): SettingsPayload => ({ groups: ["g"], settings: [temperature(raw)] });

let root: HTMLDivElement;
let save: Mock<(v: unknown) => Promise<string | null>>;
let setError: Mock<(e: string | null) => void>;
let setNote: Mock<(n: string | null) => void>;

const input = () => root.querySelector("input")!;

/** Renders the field for the stored value, the way the page re-renders after the agent answers. */
const show = (raw: number) => act(() => {
  render(<Field s={temperature(raw)} labelId="l" save={save} setError={setError} setNote={setNote} />, root);
});

const type = (text: string) => act(() => {
  input().value = text;
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (k: string) => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  // The agent clamps like the real one and answers with the stored value.
  save = vi.fn(async (v: unknown) => {
    const raw = Math.min(1.5, Math.max(0, Number(v)));
    settings.value = payload(raw);
    await show(raw);
    return null;
  });
  setError = vi.fn();
  setNote = vi.fn();
  settings.value = payload(0.1);
});

afterEach(() => { render(null, root); root.remove(); });

describe("number field", () => {
  it("is a spinbutton with its range", async () => {
    await show(0.1);
    expect(input().getAttribute("role")).toBe("spinbutton");
    expect(input().getAttribute("aria-valuemin")).toBe("0");
    expect(input().getAttribute("aria-valuemax")).toBe("1.5");
    expect(input().getAttribute("aria-valuenow")).toBe("0.1");
  });

  it("saves a typed number on Enter, also with a decimal comma", async () => {
    await show(0.1);
    await type("0,4");
    await key("Enter");
    expect(save).toHaveBeenCalledWith(0.4);
    expect(input().value).toBe("0.4");
    await vi.waitFor(() => expect(setNote).toHaveBeenLastCalledWith(null));
  });

  it("drops the edit on Escape", async () => {
    await show(0.1);
    await type("1.2");
    await key("Escape");
    expect(save).not.toHaveBeenCalled();
    expect(input().value).toBe("0.1");
  });

  it("steps with the arrow keys inside the range", async () => {
    await show(1.4);
    await key("ArrowUp");
    expect(input().value).toBe("1.5");
    await key("ArrowUp");
    expect(input().value).toBe("1.5");
    await key("Enter");
    expect(save).toHaveBeenCalledWith(1.5);
  });

  it("says so when the agent kept the value at the edge of the range", async () => {
    await show(0.1);
    await type("9");
    await key("Enter");
    expect(save).toHaveBeenCalledWith(9);
    expect(input().value).toBe("1.5");
    await vi.waitFor(() => expect(setNote).toHaveBeenLastCalledWith("Kept at 1.5, the maximum."));
  });

  it("refuses text that is not a number", async () => {
    await show(0.1);
    await type("abc");
    await key("Enter");
    expect(save).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledWith("Enter a number.");
    expect(input().value).toBe("0.1");
  });
});

describe("stepNumber", () => {
  const tokens: SettingView = { id: "maxTokens", group: "g", label: "x", hint: "", kind: "number", step: 1024, min: 1024, max: 65536, value: "", raw: 8192 };
  it("steps by the setting's step and keeps its precision", () => {
    expect(stepNumber("0.1", 1, temperature(0.1))).toBe("0.2");
    expect(stepNumber("0.2", -1, temperature(0.1))).toBe("0.1");
    expect(stepNumber("0", -1, temperature(0.1))).toBe("0");
    expect(stepNumber("8192", 1, tokens)).toBe("9216");
    expect(stepNumber("65000", 1, tokens)).toBe("65536");
  });

  it("starts from the stored value when the text is not a number", () => {
    expect(stepNumber("abc", 1, temperature(0.3))).toBe("0.4");
  });
});
