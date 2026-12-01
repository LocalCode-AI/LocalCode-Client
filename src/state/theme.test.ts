// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { applyTheme, holidaySeason, initialTheme, setSnow, setTheme, snow, theme } from "./theme";

describe("themes", () => {
  beforeEach(() => localStorage.clear());

  it("is Winter in the holiday season and Dark the rest of the year, until you choose", () => {
    expect(holidaySeason(new Date(2026, 11, 1))).toBe(true);
    expect(holidaySeason(new Date(2027, 0, 6))).toBe(true);
    expect(holidaySeason(new Date(2027, 0, 7))).toBe(false);
    expect(initialTheme(new Date(2026, 11, 24))).toBe("winter");
    expect(initialTheme(new Date(2026, 6, 1))).toBe("dark");
    setTheme("light");
    expect(initialTheme(new Date(2026, 11, 24))).toBe("light");
  });

  it("puts the theme on the page and keeps the choice", () => {
    setTheme("winter");
    expect(theme.value).toBe("winter");
    expect(document.documentElement.dataset.theme).toBe("winter");
    expect(localStorage.getItem("localcode.theme")).toBe("winter");
    applyTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("keeps snowfall on unless it is turned off", () => {
    setSnow(false);
    expect(snow.value).toBe(false);
    expect(localStorage.getItem("localcode.snow")).toBe("off");
    setSnow(true);
    expect(localStorage.getItem("localcode.snow")).toBe("on");
  });
});
