// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const app = await import("../state/app");
const ui = await import("../state/ui");
const update = await import("../state/update");
const tour = await import("../state/tour");
const { introShowing } = await import("./Intro");
const { Tour } = await import("./Tour");
const { TOUR_STEPS } = await import("./tourSteps");

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const press = (k: string, init: KeyboardEventInit = {}, target: Element = document.activeElement ?? document.body) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(e); });
  return e;
};
const title = () => $(".tour-card .tour-title")?.textContent;
const mount = () => act(() => { render(<Tour />, root); });
const settle = async () => { await act(async () => { vi.runAllTimers(); }); };

beforeEach(() => {
  vi.useFakeTimers();
  // Motion off: the card swaps at once and the layer goes without waiting for an animation.
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  tour.tourWanted.value = false;
  tour.tourOpen.value = false;
  tour.tourAsked.value = false;
  tour.tourStep.value = 0;
  app.booted.value = true;
  app.page.value = "chat";
  ui.paletteOpen.value = false;
  ui.sidebarOpen.value = true;
  introShowing.value = false;
  update.updateDialog.value = false;
  update.justUpdated.value = null;
  update.leaving.value = null;
  localStorage.clear();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.body.className = "";
  vi.useRealTimers();
});

describe("when the tour comes", () => {
  it("comes on the first start once the window has settled, and opens the sidebar it points into", async () => {
    ui.sidebarOpen.value = false;
    tour.tourWanted.value = true;
    mount();
    expect($(".tour")).toBeNull();
    await settle();
    expect($(".tour")).not.toBeNull();
    expect(ui.sidebarOpen.value).toBe(true);
    expect(title()).toBe("Welcome to LocalCode");
    expect(localStorage.getItem("localcode.tourSeen")).toBe("1");
  });

  it.each([
    ["the intro", () => { introShowing.value = true; }, () => { introShowing.value = false; }],
    ["the first connection (the onboarding is not there yet)", () => { app.booted.value = false; }, () => { app.booted.value = true; }],
    ["Settings", () => { app.page.value = "settings"; }, () => { app.page.value = "chat"; }],
    ["the palette", () => { ui.paletteOpen.value = true; }, () => { ui.paletteOpen.value = false; }],
    ["the update's announcement", () => { update.updateDialog.value = true; }, () => { update.updateDialog.value = false; }],
    ["the Updated to moment", () => { update.justUpdated.value = { version: "0.4.0", notes: null }; }, () => { update.justUpdated.value = null; }],
  ])("waits for %s", async (_name, hold, free) => {
    act(hold);
    tour.tourWanted.value = true;
    mount();
    await settle();
    expect($(".tour")).toBeNull();
    act(free);
    await settle();
    expect($(".tour")).not.toBeNull();
  });

  it("steps aside for an update announced while it is open, and comes back where it was", async () => {
    tour.tourWanted.value = true;
    mount();
    await settle();
    press("ArrowRight");
    press("ArrowRight");
    expect(title()).toBe("Start a chat");
    act(() => { update.updateDialog.value = true; });
    await settle();
    expect($(".tour")).toBeNull();
    act(() => { update.updateDialog.value = false; });
    await settle();
    expect(title()).toBe("Start a chat");
  });

  it("does not come without being asked for", async () => {
    mount();
    await settle();
    expect($(".tour")).toBeNull();
  });

  it("comes again from the welcome when asked for, once Settings has closed", async () => {
    tour.tourStep.value = 4;
    app.page.value = "settings";
    mount();
    act(() => { app.page.value = "chat"; tour.requestTour(); });
    await settle();
    expect(title()).toBe("Welcome to LocalCode");
  });
});

describe("the card", () => {
  beforeEach(async () => {
    tour.tourWanted.value = true;
    mount();
    await settle();
  });

  it("is a labelled dialog with the focus on its main button, and says each step aloud", () => {
    const card = $(".tour-card")!;
    expect(card.getAttribute("role")).toBe("dialog");
    expect(card.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(card.getAttribute("aria-labelledby")!)?.textContent).toBe("Welcome to LocalCode");
    expect(document.activeElement?.classList.contains("tour-next")).toBe(true);
    expect(document.activeElement?.textContent).toContain("Take the tour");
    expect($(".tour [aria-live]")?.textContent).toBe(`Step 1 of ${TOUR_STEPS.length}: Welcome to LocalCode`);
    press("ArrowRight");
    expect($(".tour [aria-live]")?.textContent).toBe(`Step 2 of ${TOUR_STEPS.length}: Three areas`);
  });

  it("steps with the arrows and Enter, and Next and Back", () => {
    press("ArrowRight");
    expect(title()).toBe("Three areas");
    press("ArrowLeft");
    expect(title()).toBe("Welcome to LocalCode");
    // Enter away from a button steps on; on a button that button presses itself.
    press("Enter", {}, document.body);
    expect(title()).toBe("Three areas");
    act(() => { $<HTMLButtonElement>(".tour-next")!.click(); });
    expect(title()).toBe("Start a chat");
    act(() => { [...document.querySelectorAll<HTMLButtonElement>(".tour-actions button")].find((b) => b.textContent === "Back")!.click(); });
    expect(title()).toBe("Three areas");
  });

  it("shows a step's keys, and a drawn permission card that asks nothing", () => {
    while (title() !== "Ask in your own words") press("ArrowRight");
    expect([...document.querySelectorAll(".tour-keys kbd")].map((k) => k.textContent)).toEqual(["/", "@", "Enter"]);
    press("ArrowRight");
    const sample = $(".tour-sample")!;
    expect(sample.getAttribute("aria-hidden")).toBe("true");
    expect(sample.querySelector("button")).toBeNull();
  });

  it("ends with Done on the last step, where the arrow goes no further", () => {
    for (let i = 0; i < TOUR_STEPS.length + 2; i++) press("ArrowRight");
    expect(title()).toBe("Make it yours");
    expect($(".tour-next")?.textContent).toContain("Done");
    expect($(".tour-skip")).toBeNull();
    act(() => { $<HTMLButtonElement>(".tour-next")!.click(); });
    expect(tour.tourOpen.value).toBe(false);
    expect($(".tour")).toBeNull();
  });

  it("skips with Escape, before anything behind it hears the key", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    const e = press("Escape");
    window.removeEventListener("keydown", behind);
    expect(e.defaultPrevented).toBe(true);
    expect(behind).not.toHaveBeenCalled();
    expect(tour.tourOpen.value).toBe(false);
  });

  it("skips with Skip tour and Skip", () => {
    act(() => { [...document.querySelectorAll<HTMLButtonElement>(".tour-actions button")].find((b) => b.textContent === "Skip")!.click(); });
    expect(tour.tourOpen.value).toBe(false);
  });

  it("holds the app's own shortcuts while it is open", () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    press("k", { ctrlKey: true });
    window.removeEventListener("keydown", behind);
    expect(behind).not.toHaveBeenCalled();
    expect(tour.tourOpen.value).toBe(true);
  });

  it("keeps Tab inside the card", () => {
    press("ArrowRight");
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".tour-card button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Skip tour", "Back", "NextEnter"]);
    buttons.at(-1)!.focus();
    press("Tab");
    expect(document.activeElement).toBe(buttons[0]);
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(buttons.at(-1));
  });

  it("stands in the middle where its target is not on screen", () => {
    // No composer here (no chat is open): the step is shown in the middle, the light closed under the card.
    while (title() !== "Ask in your own words") press("ArrowRight");
    expect($<HTMLElement>(".tour-plug")!.style.opacity).toBe("1");
    expect($<HTMLElement>(".tour-ring")!.style.opacity).toBe("0");
  });

  it("opens the light on a target that is there", () => {
    const target = document.createElement("div");
    target.dataset.tour = "areas";
    target.getBoundingClientRect = () => ({ left: 8, top: 60, width: 230, height: 30, right: 238, bottom: 90, x: 8, y: 60, toJSON: () => ({}) });
    document.body.appendChild(target);
    press("ArrowRight");
    expect($<HTMLElement>(".tour-plug")!.style.opacity).toBe("0");
    expect($<HTMLElement>(".tour-ring")!.style.opacity).toBe("1");
    // The ring's top left corner sits on the target, PAD px out.
    expect($<HTMLElement>(".tour-r-tl")!.style.transform).toMatch(/^translate\(2px, 54px\)/);
    target.remove();
  });
});
