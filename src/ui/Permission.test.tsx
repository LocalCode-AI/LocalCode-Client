// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionOption } from "../acp/types";
import type { Item } from "../state/chat";

const answerPermission = vi.fn();
vi.mock("../state/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/app")>()),
  answerPermission: (optionId: string) => answerPermission(optionId),
}));

const app = await import("../state/app");
const { Permission } = await import("./Permission");

type ToolItem = Extract<Item, { type: "tool" }>;
const OPTIONS: PermissionOption[] = [
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "deny", name: "Deny", kind: "reject_once" },
];
const step = (dangerous = false): ToolItem => ({
  type: "tool", id: "t1", title: dangerous ? "Run rm -rf build" : "Edit src/a.ts", kind: dangerous ? "execute" : "edit",
  status: "pending", output: "", ...(dangerous ? { dangerous } : {}),
});

let root: HTMLDivElement;
let now = 1_000_000;

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  answerPermission.mockClear();
  app.activeId.value = "c";
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
  app.chatState("c").value = { items: [], running: false, mode: "build" };
});

/** The agent asks; the card mounts with the question at `now`. */
async function ask(item: ToolItem): Promise<void> {
  app.chatState("c").value = { items: [item], running: true, mode: "build", permission: { toolCallId: item.id, options: OPTIONS } };
  await act(() => { render(<Permission item={item} />, root); });
}

const card = () => root.querySelector<HTMLElement>(".permission")!;
const allowButton = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Allow"))!;
/** A key press where the focus is, as the browser would send it. */
const press = (key: string, init: KeyboardEventInit = {}) => {
  const target = document.activeElement ?? document.body;
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
/** On WebKit a click on a tool row leaves the focus on the page. */
const focusPage = () => (document.activeElement as HTMLElement | null)?.blur();

describe("the permission card", () => {
  it("puts the focus on Allow when it appears, so Enter is that button's own press", async () => {
    await ask(step());
    expect(document.activeElement).toBe(allowButton());
  });

  it("puts the focus on the card itself for a dangerous step", async () => {
    await ask(step(true));
    expect(document.activeElement).toBe(card());
  });

  it("ignores Enter for 400 ms after it appears", async () => {
    await ask(step());
    focusPage();
    now += 399;
    press("Enter");
    expect(answerPermission).not.toHaveBeenCalled();
    now += 1;
    press("Enter");
    expect(answerPermission).toHaveBeenCalledWith("allow");
  });

  it("an early Enter does not press the focused Allow button either", async () => {
    await ask(step());
    now += 100;
    expect(press("Enter").defaultPrevented).toBe(true);
    expect(answerPermission).not.toHaveBeenCalled();
  });

  it("ignores a held Enter", async () => {
    await ask(step());
    now += 1000;
    expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true);
    focusPage();
    press("Enter", { repeat: true });
    expect(answerPermission).not.toHaveBeenCalled();
  });

  it("leaves Enter on the focused Allow button to the button", async () => {
    await ask(step());
    now += 1000;
    const e = press("Enter");
    expect(e.defaultPrevented).toBe(false);
    expect(answerPermission).not.toHaveBeenCalled();
    allowButton().click();
    expect(answerPermission).toHaveBeenCalledWith("allow");
  });

  it("a dangerous card takes Enter only on its focused Allow button", async () => {
    await ask(step(true));
    now += 1000;
    press("Enter"); // focus on the card
    focusPage();
    press("Enter"); // focus on the page
    expect(answerPermission).not.toHaveBeenCalled();
    allowButton().focus();
    expect(press("Enter").defaultPrevented).toBe(false);
    allowButton().click();
    expect(answerPermission).toHaveBeenCalledWith("allow");
  });

  it("Escape denies, also from the focused Allow button", async () => {
    await ask(step());
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(answerPermission).toHaveBeenCalledWith("deny");
  });

  it("does not take the caret from a message being written", async () => {
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    field.value = "half a thought";
    field.focus();
    await ask(step());
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

describe("where the focus is when the card appears", () => {
  /** Puts `html` on the page and focuses its `[data-focus]` element. */
  const focusIn = (html: string) => {
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);
    host.querySelector<HTMLElement>("[data-focus]")!.focus();
    return host;
  };

  it("takes it from the page, the empty composer and the transcript", async () => {
    for (const html of [
      `<div class="composer"><textarea data-focus></textarea></div>`,
      `<div class="scroll"><div class="column"><button data-focus>Read src/a.ts</button></div></div>`,
    ]) {
      const host = focusIn(html);
      await ask(step());
      expect(document.activeElement).toBe(allowButton());
      await act(() => { render(null, root); });
      host.remove();
    }
  });

  it("leaves it in an open picker, menu, the palette, settings and skills", async () => {
    for (const html of [
      `<div class="picker" role="listbox" tabindex="-1" data-focus></div>`,
      `<div class="row-menu" role="menu"><button role="menuitem" data-focus>Rename</button></div>`,
      `<div class="palette" role="dialog"><label class="palette-search"><input data-focus></label></div>`,
      `<div class="column settings"><input data-focus></div>`,
      `<div class="column settings skills"><button data-focus>New skill</button></div>`,
    ]) {
      const host = focusIn(html);
      const before = document.activeElement;
      await ask(step());
      expect(document.activeElement).toBe(before);
      await act(() => { render(null, root); });
      host.remove();
    }
  });
});

describe("Space on the card", () => {
  const keyup = (key: string) => {
    const e = new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return e;
  };

  it("is ignored for 400 ms after the card appears, on keydown and keyup", async () => {
    await ask(step());
    now += 100;
    expect(press(" ").defaultPrevented).toBe(true);
    expect(keyup(" ").defaultPrevented).toBe(true);
    now += 300;
    expect(press(" ").defaultPrevented).toBe(false);
    expect(keyup(" ").defaultPrevented).toBe(false);
  });

  it("ignores a held Space", async () => {
    await ask(step());
    now += 1000;
    expect(press(" ", { repeat: true }).defaultPrevented).toBe(true);
    expect(keyup(" ").defaultPrevented).toBe(true);
    // A fresh press works again.
    expect(press(" ").defaultPrevented).toBe(false);
  });

  it("on a dangerous card only presses an Allow the user moved to", async () => {
    await ask(step(true));
    now += 1000;
    // On the card itself Space does nothing.
    press(" ");
    keyup(" ");
    expect(answerPermission).not.toHaveBeenCalled();
    allowButton().focus();
    expect(press(" ").defaultPrevented).toBe(false);
  });
});
