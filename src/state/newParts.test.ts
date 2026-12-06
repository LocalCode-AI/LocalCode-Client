import { describe, it, expect } from "vitest";
import { fitBox, readLayout, snapColumns, DEFAULT_LAYOUT } from "./layout";
import { ringOf } from "./usageRing";
import { serverLine } from "../ui/ConnectionTest";
import { doorsOpen, todaysDoor, workFolders } from "./advent";

describe("window layout", () => {
  it("keeps the usual columns by default, and puts each panel at its side, the sidebar outermost", () => {
    expect(snapColumns(DEFAULT_LAYOUT, { sidebar: true, preview: true }).areas).toBe('"side main pv"');
    expect(snapColumns({ sidebar: "right", preview: "right" }, { sidebar: true, preview: true }).areas).toBe('"main pv side"');
    expect(snapColumns({ sidebar: "left", preview: "left" }, { sidebar: true, preview: true }).areas).toBe('"side pv main"');
    expect(snapColumns({ sidebar: "right", preview: "left" }, { sidebar: false, preview: true }).areas).toBe('"pv main"');
    expect(snapColumns(DEFAULT_LAYOUT, { sidebar: true, preview: false }).columns).toBe("min(var(--sidebar-w, 248px), 45vw) minmax(0, 1fr)");
  });

  it("reads only a layout it understands, and keeps a floating panel in the window", () => {
    expect(readLayout("nonsense")).toBe(DEFAULT_LAYOUT);
    expect(readLayout(JSON.stringify({ mode: "free", sidebar: "up", preview: "left", float: { sidebar: { x: "a" } } }))).toMatchObject({ mode: "free", sidebar: "left", preview: "left" });
    expect(fitBox({ x: -50, y: 5000, w: 10, h: 99999 }, { w: 1000, h: 700 })).toEqual({ x: 0, y: 660, w: 220, h: 700 });
  });
});

describe("usage ring", () => {
  it("fills against the median of your other days, and counts the week and the month", () => {
    const day = (d: string, out: number) => ({ day: d, turns: 1, tokensOut: out, tokensIn: out * 3 });
    const v = ringOf({ days: [day("2026-12-01", 100), day("2026-12-02", 0), day("2026-12-03", 300), day("2026-12-04", 200), day("2026-12-05", 150)] });
    expect(v.usual).toBe(200);
    expect(v.today.out).toBe(150);
    expect(v.fill).toBe(0.75);
    expect(v.month).toMatchObject({ out: 750, in: 2250, turns: 5 });
    expect(ringOf({ days: [day("2026-12-05", 10)] }).fill).toBe(1);
  });
});

describe("connection test", () => {
  it("says what works or what to do", () => {
    expect(serverLine({ url: "u", ok: true, ms: 12, models: 3, hasModel: true }, { provider: "ollama", model: "m" })).toBe("Answers in 12 ms · 3 models · has m");
    expect(serverLine({ url: "u", ok: true, ms: 9, models: 1, hasModel: false }, { provider: "ollama", model: "m" })).toBe("Answers in 9 ms · 1 model · no m");
    expect(serverLine({ url: "u", ok: false, ms: 0, models: 0, hasModel: false }, { provider: "ollama", model: "m" })).toMatch(/OLLAMA_HOST=0.0.0.0/);
  });
});

describe("advent", () => {
  it("opens a door a day in December 2026 and all of them after Christmas", () => {
    expect(doorsOpen(new Date(2026, 10, 30))).toBe(0);
    expect(doorsOpen(new Date(2026, 11, 6, 0, 1))).toBe(6);
    expect(doorsOpen(new Date(2026, 11, 31))).toBe(24);
    expect(doorsOpen(new Date(2027, 0, 2))).toBe(24);
    expect(todaysDoor(new Date(2026, 11, 25))).toBe(0);
  });
  it("reads your year from the folders you worked in, a worktree's project once", () => {
    const c = (cwd: string, project?: string) => ({ id: cwd, title: "", cwd, mode: "build", updatedAt: 0, ...(project ? { worktree: { branch: "b", base: "main", project } } : {}) }) as never;
    expect(workFolders([c("/a"), c("/a"), c("/wt/x", "/b"), c("")])).toEqual(["/a", "/b"]);
  });
});
