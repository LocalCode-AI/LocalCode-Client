// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Where the tour can be found again: the palette's "Show the tour" and Settings > Desktop.
vi.mock("../state/app", async (real) => ({ ...(await real<typeof import("../state/app")>()), setSetting: vi.fn(async () => null), completeFiles: async () => [] }));

const app = await import("../state/app");
const ui = await import("../state/ui");
const tour = await import("../state/tour");
const { Palette } = await import("./Palette");
const { Settings } = await import("./Settings");

let root: HTMLDivElement;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  tour.tourWanted.value = false;
  tour.tourOpen.value = false;
  tour.tourAsked.value = false;
  app.settings.value = { groups: ["Interface"], settings: [] };
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.body.className = "";
});

describe("finding the tour again", () => {
  it("is a command in the palette that closes it and asks for the tour", async () => {
    ui.paletteOpen.value = true;
    await act(async () => { render(<Palette />, root); });
    const input = root.querySelector<HTMLInputElement>(".palette-search input")!;
    input.value = "tour";
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    const item = $$(".picker-item").find((b) => b.textContent?.includes("Show the tour"));
    expect(item).toBeDefined();
    await act(() => { item!.click(); });
    expect(ui.paletteOpen.value).toBe(false);
    expect(tour.tourWanted.value).toBe(true);
    expect(tour.tourAsked.value).toBe(true);
  });

  it("is a row under Settings > App whose Show again closes Settings and asks for the tour", async () => {
    app.page.value = "settings";
    await act(async () => { render(<Settings />, root); });
    await act(() => { $$(".settings-tab").find((b) => b.querySelector(".settings-tab-text > span")?.textContent === "App")!.click(); });
    const row = root.querySelector('[data-setting="tour"]')!;
    expect(row.querySelector(".set-label")?.textContent).toBe("Tour");
    const button = [...row.querySelectorAll("button")].find((b) => b.textContent === "Show again")!;
    await act(() => { button.click(); });
    expect(app.page.value).toBe("chat");
    expect(tour.tourWanted.value).toBe(true);
  });
});
