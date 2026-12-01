import { describe, expect, it } from "vitest";
import {
  applyPhase, compareVersions, displayPath, doneLine, failedPhase, finished, freshProgress, modeFor, olderVersion,
  PHASES, primaryLabel, stepDetail, welcomeText,
} from "./flow";

describe("setup flow", () => {
  it("compares versions like the Rust side", () => {
    expect(compareVersions("0.3.0", "0.2.9")).toBe(1);
    expect(compareVersions("0.3.0", "0.3.0")).toBe(0);
    expect(compareVersions("0.10.0", "0.9.1")).toBe(1);
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBe(-1);
    expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
  });

  it("knows a first install from an update, a repair and an older version", () => {
    expect(modeFor("0.3.0", null)).toBe("install");
    expect(modeFor("0.3.0", { version: "0.2.1", dir: "C:\\x" })).toBe("update");
    expect(modeFor("0.3.0", { version: "0.3.0", dir: "C:\\x" })).toBe("reinstall");
    expect(modeFor("0.3.0", { version: "0.4.0", dir: "C:\\x" })).toBe("downgrade");
  });

  it("says on the main button what will happen", () => {
    expect(primaryLabel("install", "0.3.0")).toBe("Install");
    expect(primaryLabel("update", "0.3.0")).toBe("Update to 0.3.0");
    expect(primaryLabel("reinstall", "0.3.0")).toBe("Reinstall");
    expect(primaryLabel("downgrade", "0.3.0")).toBe("Install 0.3.0 anyway");
  });

  it("writes no dashes and names the installed version in an update", () => {
    const t = welcomeText("update", "0.3.0", { version: "0.2.1", dir: "C:\\x" });
    expect(t.line).toContain("0.2.1");
    for (const mode of ["install", "update", "reinstall", "downgrade"] as const) {
      const w = welcomeText(mode, "0.3.0", { version: "0.2.1", dir: "C:\\x" });
      for (const text of [w.line, w.foot, ...w.greeting.words]) expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(w.greeting.em).toBeLessThan(w.greeting.words.length);
    }
    expect(doneLine("install", "0.3.0", true, true)).toContain("nothing was installed");
  });

  it("moves each phase from pending to running to done, and keeps a failure's reason", () => {
    let p = freshProgress();
    expect(PHASES.map((ph) => p.steps[ph])).toEqual(["pending", "pending", "pending", "pending"]);
    p = applyPhase(p, { phase: "prepare", state: "running" });
    p = applyPhase(p, { phase: "prepare", state: "done" });
    p = applyPhase(p, { phase: "copy", state: "running" });
    expect(p.steps).toMatchObject({ prepare: "done", copy: "running", shortcuts: "pending" });
    expect(failedPhase(p)).toBeNull();
    p = applyPhase(p, { phase: "copy", state: "failed", detail: "The installer stopped with code 5." });
    expect(failedPhase(p)).toBe("copy");
    expect(p.notes.copy).toBe("The installer stopped with code 5.");
    // Trying again starts the phase without the old reason.
    p = applyPhase(p, { phase: "copy", state: "running" });
    expect(p.notes.copy).toBeUndefined();
    expect(finished(p)).toBe(false);
  });

  it("ignores phases it does not know", () => {
    const p = freshProgress();
    expect(applyPhase(p, { phase: "nope" as never, state: "done" })).toBe(p);
  });

  it("describes each step honestly, without percentages", () => {
    const ctx = { mode: "install" as const, dir: "~\\AppData\\Local\\LocalCode", desktop: false, version: "0.3.0" };
    expect(stepDetail("copy", "running", ctx)).toBe("Copying files to ~\\AppData\\Local\\LocalCode");
    expect(stepDetail("shortcuts", "done", ctx)).toBe("Start menu ready");
    expect(stepDetail("shortcuts", "done", { ...ctx, desktop: true })).toBe("Start menu and desktop ready");
    expect(stepDetail("shortcuts", "running", { ...ctx, mode: "update" })).toBe("Keeping your shortcuts");
    expect(stepDetail("done", "done", ctx)).toBe("LocalCode 0.3.0 is installed");
    expect(stepDetail("prepare", "failed", ctx, "This setup is damaged. Download it again.")).toBe("This setup is damaged. Download it again.");
    expect(stepDetail("copy", "pending", ctx)).toBe("");
    for (const ph of PHASES) for (const s of ["running", "done"] as const) expect(stepDetail(ph, s, ctx)).not.toMatch(/%|\u2013|\u2014/);
  });

  it("shows the home folder as ~ and leaves other paths alone", () => {
    expect(displayPath("C:\\Users\\Ann\\AppData\\Local\\LocalCode", "C:\\Users\\Ann")).toBe("~\\AppData\\Local\\LocalCode");
    expect(displayPath("c:\\users\\ann\\x", "C:\\Users\\Ann\\")).toBe("~\\x");
    expect(displayPath("C:\\Users\\Anna\\x", "C:\\Users\\Ann")).toBe("C:\\Users\\Anna\\x");
    expect(displayPath("D:\\Apps\\LocalCode", "C:\\Users\\Ann")).toBe("D:\\Apps\\LocalCode");
    expect(displayPath("D:\\Apps", "")).toBe("D:\\Apps");
  });

  it("makes up an older version for the preview's update", () => {
    expect(olderVersion("0.3.0")).toBe("0.2.4");
    expect(olderVersion("0.3.2")).toBe("0.3.1");
    expect(olderVersion("1.0.0")).toBe("0.9.0");
    expect(compareVersions("0.3.0", olderVersion("0.3.0"))).toBe(1);
  });
});
