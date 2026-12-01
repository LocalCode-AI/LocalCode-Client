// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version as running } from "../../package.json";
import { appUpdate, detectUpdated, initUpdates, justUpdated, restartNow, startUpdate, updateDialog, updateStatus } from "./update";
import { DEMO_NOTES, demoMode, demoProgress, demoUpdated, demoUpdater, demoVersion } from "./updateDemo";

// The update preview: only with the shell's mark, it pretends a whole update and records nothing.

const mark = (v: unknown) => { (globalThis as Record<string, unknown>).__LOCALCODE_DEMO_UPDATE__ = v; };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  appUpdate.value = null;
  updateDialog.value = false;
  justUpdated.value = null;
  updateStatus.value = { kind: "idle" };
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).__LOCALCODE_DEMO_UPDATE__;
  vi.useRealTimers();
});

describe("without the shell's mark", () => {
  it("is never on", async () => {
    expect(demoMode()).toBeNull();
    expect(demoUpdated()).toBe(false);
    for (const v of ["1", "yes", true, 1, "Offer", ""]) {
      mark(v);
      expect(demoMode(), String(v)).toBeNull();
    }
  });

  it("leaves a normal start to the real updater, which a plain page does not have", async () => {
    await initUpdates({ autoCheck: true, recover: () => {} });
    expect(updateStatus.value).toEqual({ kind: "notSetUp" });
    expect(appUpdate.value).toBeNull();
  });
});

describe("the preview", () => {
  it("offers the next minor version with its notes and opens the announcement, at every start", async () => {
    mark("offer");
    await initUpdates({ autoCheck: false, recover: () => {} });
    expect(appUpdate.value).toEqual({ version: demoVersion(running), notes: DEMO_NOTES, phase: { kind: "available" } });
    expect(updateDialog.value).toBe(true);
    // Nothing recorded: the next preview offers it again.
    expect(localStorage.length).toBe(0);
  });

  it("downloads in about four seconds, checks for a moment, and is ready", async () => {
    vi.useFakeTimers();
    mark("offer");
    await initUpdates({ autoCheck: false, recover: () => {} });
    const run = startUpdate();
    await vi.advanceTimersByTimeAsync(2000);
    const mid = appUpdate.value!.phase;
    expect(mid.kind).toBe("downloading");
    await vi.advanceTimersByTimeAsync(2200);
    expect(appUpdate.value!.phase).toMatchObject({ kind: "downloading", downloaded: 41_630_000, total: 41_630_000 });
    await vi.advanceTimersByTimeAsync(1400);
    await run;
    expect(appUpdate.value!.phase).toEqual({ kind: "ready", installed: false });
    expect(localStorage.length).toBe(0);
  });

  it("with fail, stops half way once with a plain sentence, then goes through", async () => {
    vi.useFakeTimers();
    mark("fail");
    await initUpdates({ autoCheck: false, recover: () => {} });
    const first = startUpdate();
    await vi.advanceTimersByTimeAsync(6000);
    await first;
    expect(appUpdate.value!.phase).toMatchObject({ kind: "failed", at: "download" });
    expect((appUpdate.value!.phase as { message: string }).message).toMatch(/^The download stopped/);
    const second = startUpdate();
    await vi.advanceTimersByTimeAsync(6000);
    await second;
    expect(appUpdate.value!.phase).toEqual({ kind: "ready", installed: false });
  });

  it("restarts in a plain page by reloading into the Updated moment", async () => {
    mark("offer");
    const reload = vi.fn();
    const api = demoUpdater("offer", running);
    const orig = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...orig, reload } });
    sessionStorage.setItem("localcode.introPlayed", "1");
    vi.useFakeTimers();
    try {
      const restart = api.restart();
      await vi.advanceTimersByTimeAsync(2000);
      await restart;
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("localcode.introPlayed")).toBeNull();
    expect(demoUpdated()).toBe(true);
    // Once.
    expect(demoUpdated()).toBe(false);
  });

  it("after its restart shows the Updated moment and offers nothing", async () => {
    mark("updated");
    detectUpdated();
    expect(justUpdated.value).toEqual({ version: demoVersion(running), notes: DEMO_NOTES });
    await initUpdates({ autoCheck: true, recover: () => {} });
    expect(appUpdate.value).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("never writes the real records, even through a restart", async () => {
    mark("offer");
    await initUpdates({ autoCheck: false, recover: () => {} });
    vi.useFakeTimers();
    const run = startUpdate();
    await vi.advanceTimersByTimeAsync(6000);
    await run;
    // A plain page has no Tauri: the preview's restart reloads (stubbed here).
    const orig = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...orig, reload: () => {} } });
    try {
      const restart = restartNow();
      // The pretend install takes a moment before the reload.
      await vi.advanceTimersByTimeAsync(2000);
      await restart;
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: orig });
    }
    expect(localStorage.getItem("localcode.appUpdateNotes")).toBeNull();
    expect(localStorage.getItem("localcode.appUpdateAnnounced")).toBeNull();
  });
});

describe("helpers", () => {
  it("names the next minor version", () => {
    expect(demoVersion("0.3.0")).toBe("0.4.0");
    expect(demoVersion("1.12.7")).toBe("1.13.0");
    expect(demoVersion("odd")).toBe("1.0.0");
  });

  it("counts up without going back, from nothing to the whole", () => {
    const at = Array.from({ length: 47 }, (_, i) => demoProgress(i));
    expect(at[0]).toBe(0);
    expect(at[46]).toBe(41_630_000);
    expect(at.every((v, i) => i === 0 || v >= at[i - 1])).toBe(true);
  });
});
