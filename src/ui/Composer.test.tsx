// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const app = await import("../state/app");
const ui = await import("../state/ui");
const { Composer } = await import("./Composer");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
});
afterEach(() => {
  render(null, root);
  root.remove();
});

const field = () => root.querySelector("textarea")!;
const type = (text: string) => act(() => {
  field().value = text;
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const open = (id: string) => act(() => { app.activeId.value = id; });
const chips = () => [...root.querySelectorAll(".chip-name")].map((c) => c.textContent);
const file = (name: string) => ({ type: "resource_link" as const, uri: `file:///p/${name}`, name });

describe("composer drafts", () => {
  it("keep each chat's unsent text and files, and bring them back on return", async () => {
    await open("a");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("half a thought");
    await act(() => { ui.addAttachments([file("a.ts")]); });

    await open("b");
    expect(field().value).toBe("");
    expect(chips()).toEqual([]);
    await type("something else");

    await open("a");
    expect(field().value).toBe("half a thought");
    expect(chips()).toEqual(["a.ts"]);

    await open("b");
    expect(field().value).toBe("something else");
  });

  it("keep the draft while another page is open", async () => {
    await open("c");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("for later");
    // Settings or Skills replace the chat view.
    await act(() => { render(null, root); });
    await act(() => { render(<Composer cwd="/p" />, root); });
    expect(field().value).toBe("for later");
  });
});

describe("the send button's ring", () => {
  it("plays when the field gets its first character, and is gone once played", async () => {
    await open("ring");
    await act(() => { render(<Composer cwd="/p" />, root); });
    expect(root.querySelector(".send-ring")).toBeNull();
    await type("h");
    const ring = root.querySelector(".send-ring")!;
    expect(ring).not.toBeNull();
    // The light's own turn ending is not the end of the ring.
    await act(() => { ring.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "ring-turn" })); });
    expect(root.querySelector(".send-ring")).not.toBeNull();
    await act(() => { ring.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "ring-fade" })); });
    expect(root.querySelector(".send-ring")).toBeNull();
    // More text plays nothing; an emptied field that gets text again does.
    await type("hi");
    expect(root.querySelector(".send-ring")).toBeNull();
    await type("");
    await type("again");
    expect(root.querySelector(".send-ring")).not.toBeNull();
    await type("");
  });
});

describe("the ring and sending", () => {
  it("stops when the message goes: it belongs to the first character, not to sending", async () => {
    await open("ring-send");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("hi there");
    expect(root.querySelector(".send-ring")).not.toBeNull();
    await act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(root.querySelector(".send-ring")).toBeNull();
  });
});
