// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Hunk, PermissionOption } from "../acp/types";
import type { Item } from "../state/chat";

const answerPermission = vi.fn();
vi.mock("../state/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/app")>()),
  answerPermission: (optionId: string, rejectHunks?: number[]) => answerPermission(optionId, rejectHunks),
}));

const app = await import("../state/app");
const { Permission } = await import("./Permission");

type ToolItem = Extract<Item, { type: "tool" }>;
const OPTIONS: PermissionOption[] = [
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "deny", name: "Deny", kind: "reject_once" },
];
const HUNKS: Hunk[] = [
  { oldStart: 2, newStart: 2, oldLines: ["two"], newLines: ["TWO"], before: ["one"], after: ["three"] },
  { oldStart: 9, newStart: 9, oldLines: ["nine"], newLines: ["NINE"], before: ["eight"], after: ["ten"] },
  { oldStart: 20, newStart: 20, oldLines: ["twenty"], newLines: [], before: [], after: [] },
];
const step = (hunks: Hunk[] | null = HUNKS): ToolItem => ({
  type: "tool", id: "t1", title: "Edit file.txt", kind: "edit", status: "pending", output: "",
  diff: { path: "file.txt", oldText: "two", newText: "TWO" }, ...(hunks ? { hunks } : {}),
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

async function ask(item: ToolItem): Promise<void> {
  app.chatState("c").value = { items: [item], running: true, mode: "build", permission: { toolCallId: item.id, options: OPTIONS } };
  await act(() => { render(<Permission item={item} />, root); });
  now += 1000;
}

const toggles = () => [...root.querySelectorAll<HTMLButtonElement>(".hunk-toggle")];
const primary = () => root.querySelector<HTMLButtonElement>(".button-primary")!;
const count = () => root.querySelector(".permission-count")?.textContent;
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith(name))!;
const click = async (b: HTMLElement) => { await act(() => { b.click(); }); };
const press = (key: string) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(e);
};

describe("a permission card with several hunks", () => {
  it("shows one switch per hunk, all taken, and the count", async () => {
    await ask(step());
    expect(toggles().map((t) => t.getAttribute("aria-checked"))).toEqual(["true", "true", "true"]);
    expect(toggles()[1].getAttribute("aria-label")).toBe("Change 2 of 3, line 9");
    expect(count()).toBe("3 of 3 changes");
    expect(primary().textContent).toContain("Allow");
    expect(primary().textContent).not.toContain("selected");
  });

  it("leaves a hunk out on a click: dimmed, counted, and the primary button allows the rest", async () => {
    await ask(step());
    await click(toggles()[1]);
    expect(toggles()[1].getAttribute("aria-checked")).toBe("false");
    expect(root.querySelectorAll(".diff-hunk")[1].classList.contains("is-off")).toBe(true);
    expect(count()).toBe("2 of 3 changes");
    expect(primary().textContent).toContain("Allow selected");
    await click(primary());
    expect(answerPermission).toHaveBeenCalledWith("allow", [1]);
  });

  it("Enter allows the selection; with every hunk taken, the whole change", async () => {
    await ask(step());
    (document.activeElement as HTMLElement | null)?.blur();
    press("Enter");
    expect(answerPermission).toHaveBeenCalledWith("allow", undefined);
  });

  it("Enter with some left out allows only the rest", async () => {
    await ask(step());
    await click(toggles()[2]);
    await click(toggles()[0]);
    (document.activeElement as HTMLElement | null)?.blur();
    press("Enter");
    expect(answerPermission).toHaveBeenCalledWith("allow", [0, 2]);
  });

  it("a second click takes the hunk back", async () => {
    await ask(step());
    await click(toggles()[0]);
    await click(toggles()[0]);
    expect(count()).toBe("3 of 3 changes");
    await click(primary());
    expect(answerPermission).toHaveBeenCalledWith("allow", undefined);
  });

  it("with every hunk left out, nothing allows and Esc denies", async () => {
    await ask(step());
    for (const t of toggles()) await click(t);
    expect(count()).toBe("0 of 3 changes");
    expect(primary().disabled).toBe(true);
    expect(button("Always").disabled).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur();
    press("Enter");
    expect(answerPermission).not.toHaveBeenCalled();
    press("Escape");
    expect(answerPermission).toHaveBeenCalledWith("deny", undefined);
  });

  it("the folder answer carries the selection too; Deny never does", async () => {
    await ask(step());
    await click(toggles()[0]);
    await click(button("Always"));
    expect(answerPermission).toHaveBeenCalledWith("always", [0]);
    answerPermission.mockClear();
    await click(button("Deny"));
    expect(answerPermission).toHaveBeenCalledWith("deny", undefined);
  });

  it("without hunks the card is as before", async () => {
    await ask(step(null));
    expect(toggles()).toEqual([]);
    expect(count()).toBeUndefined();
    expect(root.querySelector(".diff")).not.toBeNull();
  });
});
