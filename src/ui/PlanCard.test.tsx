// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanEntry } from "../acp/types";
import type { Item } from "../state/chat";

const app = await import("../state/app");
const { PlanCard, planState } = await import("./PlanCard");
const { ChatView } = await import("./ChatView");

type PlanItem = Extract<Item, { type: "plan" }>;
const item = (entries: PlanEntry[]): PlanItem => ({ type: "plan", id: "p1", entries });
const three: PlanEntry[] = [
  { content: "Find the config loader", status: "completed" },
  { content: "Add the setting", status: "in_progress" },
  { content: "Run the tests", status: "pending" },
];

beforeAll(() => {
  // jsdom has neither: the count and the thread's growth just land on their end state.
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  if (typeof Element.prototype.animate !== "function") {
    Element.prototype.animate = vi.fn(() => ({ cancel() {}, addEventListener() {}, playState: "finished", finished: Promise.resolve(), effect: null }) as unknown as Animation);
  }
});

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
});

/** The card where it lives: on the thread of a running turn. */
const draw = (p: PlanItem) => render(<div class="turn is-live"><div class="thread"><PlanCard item={p} /></div></div>, root);
const rows = () => [...root.querySelectorAll<HTMLElement>(".plan-entry")];

describe("PlanCard", () => {
  it("draws a step with its row and a knot per entry, in each entry's state", async () => {
    await act(() => draw(item(three)));
    const step = root.querySelector(".step")!;
    expect(step.className).toBe("step step-tool step-plan knot-idle");
    expect(step.querySelector(".tool-title")!.textContent).toBe("To-dos");
    expect(step.querySelector(".plan-count")!.textContent).toBe("1 of 3");
    expect(root.querySelector(".plan")!.getAttribute("aria-label")).toBe("To-dos, 1 of 3 done");
    expect(rows().map((r) => r.className)).toEqual(["plan-entry is-completed", "plan-entry is-in-progress", "plan-entry is-pending"]);
    expect(rows().map((r) => r.querySelector(".plan-text")!.textContent)).toEqual(three.map((e) => e.content));
    // The state is read out, since the knot is only drawn.
    expect(rows().map((r) => r.querySelector(".sr-only")!.textContent)).toEqual([", done", ", in progress", ", to do"]);
    expect(root.querySelector(".plan-node")!.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector(".plan-check path")!.getAttribute("pathLength")).toBe("1");
  });

  it("puts the check on its row once every entry is done", async () => {
    const done = three.map((e) => ({ ...e, status: "completed" as const }));
    await act(() => draw(item(done)));
    expect(root.querySelector(".step")!.classList.contains("knot-done")).toBe(true);
    expect(root.querySelector(".tool-row .status-mark")!.getAttribute("aria-label")).toBe("All done");
    expect(planState(done)).toBe("done");
    expect(planState(three)).toBe("idle");
    expect(planState([])).toBe("idle");
  });

  it("draws nothing for an empty list", async () => {
    await act(() => draw(item([])));
    expect(root.innerHTML).toBe('<div class="turn is-live"><div class="thread"></div></div>');
  });

  it("ticks off in place: entries it opened with are just there, a new one grows in, a changed one plays its change", async () => {
    await act(() => draw(item(three)));
    const before = rows();
    expect(before.some((r) => r.classList.contains("is-new") || r.classList.contains("is-moved"))).toBe(false);
    const next: PlanEntry[] = [
      three[0],
      { content: "Add the setting", status: "completed" },
      { content: "Run the tests", status: "in_progress" },
      { content: "Update the README", status: "pending" },
    ];
    await act(() => draw(item(next)));
    const after = rows();
    // The same rows, updated where they stand.
    expect(after.slice(0, 3)).toEqual(before);
    expect(after.map((r) => r.className)).toEqual([
      "plan-entry is-completed",
      "plan-entry is-completed is-moved",
      "plan-entry is-in-progress is-moved",
      "plan-entry is-pending is-new is-moved",
    ]);
    // The count counts on to its new value (a frame later here: the test's animation is already done).
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(root.querySelector(".plan-count")!.textContent).toBe("2 of 4");
  });
});

describe("the list in a chat", () => {
  const show = async (items: Item[], running: boolean) => {
    app.page.value = "chat";
    app.chats.value = [{ id: "c", title: "Chat", cwd: "/p/api", mode: "build", updatedAt: 1 }];
    app.chatState("c").value = { items, running, mode: "build" };
    app.activeId.value = "c";
    await act(() => { render(<ChatView />, root); });
  };
  const steps = () => [...root.querySelectorAll(".thread > .step")].map((s) => s.className);

  it("hangs on the running turn's thread, with the Working row after it while the agent goes on", async () => {
    await show([{ type: "user", id: "u", text: "do it" }, { type: "plan", id: "p", entries: three }], true);
    expect(steps()).toEqual([
      "step step-tool step-plan knot-idle",
      "step step-tool knot-running step-working",
    ]);
  });

  it("ends a finished turn's thread at its knot when the list is the last step", async () => {
    await show([{ type: "user", id: "u", text: "do it" }, { type: "plan", id: "p", entries: three }], false);
    expect(root.querySelector(".thread")!.classList.contains("ends-on-knot")).toBe(true);
    expect(steps()).toEqual(["step step-tool step-plan knot-idle"]);
  });
});
