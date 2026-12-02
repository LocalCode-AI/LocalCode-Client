// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The file dialogs run in the shell; here they are stand-ins.
const exportThemeFile = vi.fn();
const pickThemeFile = vi.fn();
vi.mock("./themeFiles", () => ({ exportThemeFile, pickThemeFile }));

const { customThemes, BASE_COLORS } = await import("../state/customThemes");
const themeState = await import("../state/theme");
const { YourThemes } = await import("./Themes");

let root: HTMLDivElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const $$ = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const button = (text: string) => $$("button").find((b) => b.textContent?.trim() === text)!;
const token = (name: string) => document.documentElement.style.getPropertyValue(name);
const type = async (el: HTMLInputElement, text: string) => {
  el.value = text;
  await act(() => { el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const key = async (el: Element, k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  await act(() => { el.dispatchEvent(e); });
  return e;
};
const show = async () => { await act(async () => { render(<YourThemes />, root); }); };
const newTheme = async (from: "Dark" | "Light" | "Winter") => {
  await act(() => { $(".theme-new").click(); });
  const item = $$('[role="option"]').find((o) => o.textContent?.includes(`From ${from}`))!;
  await act(() => { item.click(); });
};
const hexOf = (k: string) => $<HTMLInputElement>(`[data-color="${k}"] .theme-hex`);

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  document.body.classList.add("no-motion");
  localStorage.clear();
  customThemes.value = [];
  themeState.setTheme("dark");
  root = document.createElement("div");
  document.body.appendChild(root);
  exportThemeFile.mockReset();
  pickThemeFile.mockReset();
});
afterEach(() => {
  render(null, root);
  root.remove();
});

describe("your themes in settings", () => {
  it("says there are none yet, and New theme starts one from a built-in theme with its editor open", async () => {
    await show();
    expect($(".set-list-none").textContent).toContain("None yet");
    await newTheme("Light");
    expect($$(".theme-list li")).toHaveLength(1);
    expect($(".theme-list li.is-on .theme-name").textContent).toBe("My theme");
    expect($(".theme-base").textContent).toBe("from Light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect($$(".theme-color").map((r) => r.querySelector(".set-label")!.textContent)).toEqual([
      "Background", "Surfaces", "Text", "Muted text", "Lines", "Blue", "Green", "Red", "Brass",
    ]);
    expect(hexOf("bg").value).toBe(BASE_COLORS.light.bg);
    expect($(".theme-ok").textContent).toBe("All text passes AA contrast.");
  });

  it("shows a typed hex colour on the app at once and keeps it", async () => {
    await show();
    await newTheme("Dark");
    await type(hexOf("blue"), "3366ff");
    expect(token("--blue")).toBe("#3366FF");
    expect(customThemes.value[0].colors.blue).toBe("#3366FF");
  });

  it("takes the colour picker's value too", async () => {
    await show();
    await newTheme("Dark");
    const picker = $<HTMLInputElement>('[data-color="green"] input[type="color"]');
    await type(picker, "#00aa55");
    expect(token("--green")).toBe("#00AA55");
    expect(hexOf("green").value).toBe("#00AA55");
  });

  it("says what a hex value looks like when one is wrong, and Escape puts the colour back without closing settings", async () => {
    await show();
    await newTheme("Dark");
    const field = hexOf("red");
    await type(field, "tomato");
    await act(() => { field.dispatchEvent(new FocusEvent("blur")); });
    expect($('[data-color="red"] .set-error').textContent).toBe("Use a hex colour like #5FA8FF.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(customThemes.value[0].colors.red).toBe(BASE_COLORS.dark.red);
    const esc = await key(field, "Escape");
    expect(esc.defaultPrevented).toBe(true);
    expect(field.value).toBe(BASE_COLORS.dark.red);
    expect($('[data-color="red"] .set-error')).toBeNull();
  });

  it("warns in brass when text falls below AA and fixes it with the suggestion", async () => {
    await show();
    await newTheme("Dark");
    await type(hexOf("muted"), "#3A3E46");
    const issue = $(".theme-issue");
    expect(issue.textContent).toMatch(/^Muted text reads \d\.\d:1 on .+, below AA \(4\.5:1\)\./);
    const fix = $<HTMLButtonElement>(".theme-fix");
    const suggested = fix.textContent!.replace("Use ", "");
    await act(() => { fix.click(); });
    expect(customThemes.value[0].colors.muted).toBe(suggested);
    expect($(".theme-issue")).toBeNull();
    expect($(".theme-ok")).not.toBeNull();
  });

  it("renames on Enter and keeps two names apart", async () => {
    await show();
    await newTheme("Dark");
    const name = $<HTMLInputElement>(".theme-name-input");
    await type(name, "Harbor");
    await key(name, "Enter");
    expect($(".theme-list li.is-on .theme-name").textContent).toBe("Harbor");
    await act(() => { button("Duplicate").click(); });
    expect($$(".theme-name").map((n) => n.textContent)).toEqual(["Harbor", "Harbor copy"]);
    await type($<HTMLInputElement>(".theme-name-input"), "Harbor");
    await act(() => { $(".theme-name-input").dispatchEvent(new FocusEvent("blur")); });
    expect($$(".theme-name").map((n) => n.textContent)).toEqual(["Harbor", "Harbor 2"]);
  });

  it("switches between your themes from the list", async () => {
    await show();
    await newTheme("Dark");
    await newTheme("Winter");
    expect(themeState.activeBase.value).toBe("winter");
    await act(() => { $$(".theme-pick")[0].click(); });
    expect(themeState.activeBase.value).toBe("dark");
    expect($(".theme-list li.is-on .theme-pick").getAttribute("aria-pressed")).toBe("true");
  });

  it("asks before deleting, starting on Cancel; the built-in theme it came from takes over", async () => {
    await show();
    await newTheme("Light");
    await act(() => { button("Delete").click(); });
    expect($(".theme-question").textContent).toBe("Delete My theme?");
    expect(document.activeElement?.textContent).toBe("Cancel");
    await act(() => { button("Cancel").click(); });
    expect(customThemes.value).toHaveLength(1);
    await act(() => { button("Delete").click(); });
    await act(() => { $$(".theme-actions button").find((b) => b.textContent === "Delete")!.click(); });
    expect(customThemes.value).toHaveLength(0);
    expect(themeState.theme.value).toBe("light");
  });

  it("turns snowfall on for this theme alone", async () => {
    await show();
    await newTheme("Dark");
    const sw = $('.theme-snow [role="switch"]');
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await act(() => { sw.click(); });
    expect(themeState.snowing.value).toBe(true);
    themeState.setTheme("dark");
    expect(themeState.snowing.value).toBe(false);
  });

  it("imports a file and says so, or says why not", async () => {
    await show();
    pickThemeFile.mockResolvedValueOnce({ ok: true, text: JSON.stringify({ name: "Harbor", base: "dark", colors: { blue: "#3366FF" } }) });
    await act(async () => { button("Import").click(); });
    expect($('.theme-row [role="status"]').textContent).toBe("Imported Harbor.");
    expect(token("--blue")).toBe("#3366FF");
    pickThemeFile.mockResolvedValueOnce({ ok: true, text: '{"colors":{"bg":"javascript:alert(1)"}}' });
    await act(async () => { button("Import").click(); });
    expect($('.theme-row [role="alert"]').textContent).toBe("colors.bg is not a hex colour like #5FA8FF.");
    expect(customThemes.value).toHaveLength(1);
    // Cancelled: nothing changes.
    pickThemeFile.mockResolvedValueOnce(null);
    await act(async () => { button("Import").click(); });
    expect(customThemes.value).toHaveLength(1);
  });

  it("exports the theme in use and says where it went", async () => {
    await show();
    await newTheme("Dark");
    exportThemeFile.mockResolvedValueOnce({ ok: true, path: "C:\\themes\\My theme.json" });
    await act(async () => { button("Export").click(); });
    expect(exportThemeFile).toHaveBeenCalledWith(expect.objectContaining({ name: "My theme", base: "dark" }));
    expect($('.theme-row [role="status"]').textContent).toBe("Saved to C:\\themes\\My theme.json");
    exportThemeFile.mockResolvedValueOnce({ ok: false, error: "Could not save to C:\\x: denied" });
    await act(async () => { button("Export").click(); });
    expect($('.theme-row [role="alert"]').textContent).toBe("Could not save to C:\\x: denied");
  });

  it("peeks at the app while the button is held", async () => {
    await show();
    await newTheme("Dark");
    const peek = button("Hold to peek");
    await act(() => { peek.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(document.documentElement.classList.contains("theme-peek")).toBe(true);
    await act(() => { peek.dispatchEvent(new Event("pointerup", { bubbles: true })); });
    expect(document.documentElement.classList.contains("theme-peek")).toBe(false);
    await key(peek, " ");
    expect(document.documentElement.classList.contains("theme-peek")).toBe(true);
    await act(() => { peek.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true })); });
    expect(document.documentElement.classList.contains("theme-peek")).toBe(false);
  });

  it("shows a theme name as text, never as markup", async () => {
    await show();
    pickThemeFile.mockResolvedValueOnce({ ok: true, text: JSON.stringify({ name: "<img src=x onerror=alert(1)>" }) });
    await act(async () => { button("Import").click(); });
    expect($(".theme-list .theme-name").textContent).toBe("<img src=x onerror=alert(1)>");
    expect(root.querySelector("img")).toBeNull();
  });
});
