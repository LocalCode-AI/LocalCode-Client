// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// send() as a chat that is still loading: the message goes out (onStart) only when the test says so.
const sends = vi.hoisted(() => [] as Array<{ text: string; onStart?: () => void }>);
vi.mock("../state/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/app")>()),
  send: async (text: string, _files: unknown, onStart?: () => void) => { sends.push({ text, onStart }); return true; },
}));

const app = await import("../state/app");
const ui = await import("../state/ui");
const { Composer } = await import("./Composer");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("no-motion");
  sends.length = 0;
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
const enter = () => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const open = (id: string) => act(() => { app.activeId.value = id; });
const chips = () => [...root.querySelectorAll(".chip-name")].map((c) => c.textContent);
const file = (name: string) => ({ type: "resource_link" as const, uri: `file:///p/${name}`, name });

describe("a message sent while its chat is still loading", () => {
  it("does not come back as a draft after a switch to another chat", async () => {
    await open("loading");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("sent while loading");
    await act(() => { ui.addAttachments([file("a.ts")]); });
    await enter();
    expect(sends.map((s) => s.text)).toEqual(["sent while loading"]);

    await open("other");
    await type("the other chat's own words");
    // The load finishes and the message goes out while the other chat is open.
    await act(() => { sends[0].onStart?.(); });
    expect(field().value).toBe("the other chat's own words");

    await open("loading");
    expect(field().value).toBe("");
    expect(chips()).toEqual([]);
    await open("other");
    expect(field().value).toBe("the other chat's own words");
  });

  it("does not come back as a draft after another page was open", async () => {
    await open("loading-page");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("sent before settings");
    await enter();
    await act(() => { render(null, root); });
    await act(() => { sends[0].onStart?.(); });
    await act(() => { render(<Composer cwd="/p" />, root); });
    expect(field().value).toBe("");
  });

  it("keeps what was typed after it in the same chat", async () => {
    await open("loading-typed");
    await act(() => { render(<Composer cwd="/p" />, root); });
    await type("first");
    await enter();
    await type("second thought");
    await act(() => { sends[0].onStart?.(); });
    expect(field().value).toBe("second thought");
  });
});
