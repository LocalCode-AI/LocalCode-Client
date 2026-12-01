// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { version as running } from "../../package.json";
import {
  amountText, appUpdate, checkNow, detectUpdated, farewellDone, formatNotes, hostFarewell, initUpdates, justUpdated, leaving,
  megabytes, restartNow, splitNotes, startUpdate, threadState, updateDialog, updatedFrom, type CheckResult, type DownloadEvent,
  type UpdaterApi,
} from "./update";

// The update as a moment: the announcement that opens by itself once, the farewell the restart
// waits for, and knowing after the restart that this start is the first of a new version.

const NEXT = "99.0.0";
const NOTES = "- feat: calmer chat switching\n- fix(export): the dialog keeps its name\n- chore: bump deps";

function fakeApi(result: CheckResult = { state: "available", version: NEXT, current: running, notes: NOTES }) {
  let failed: (message: string) => void = () => {};
  const api = {
    check: vi.fn(async () => result),
    download: vi.fn(async (_on: (e: DownloadEvent) => void) => ({ installed: false })),
    restart: vi.fn(async () => {}),
    discard: vi.fn(async () => {}),
    onRestartFailed: vi.fn((cb: (message: string) => void) => { failed = cb; }),
  } satisfies UpdaterApi;
  return { api, fail: (m: string) => failed(m) };
}

const HOUR = 60 * 60 * 1000;
const start = (api: UpdaterApi, now = 1_000_000) => initUpdates({ api, autoCheck: true, recover: () => {}, now });

beforeEach(() => {
  localStorage.clear();
  appUpdate.value = null;
  updateDialog.value = false;
  leaving.value = null;
  justUpdated.value = null;
});

describe("the announcement", () => {
  it("opens by itself once per version, then only the banner stays", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    expect(updateDialog.value).toBe(true);
    updateDialog.value = false;
    await start(api, 7 * HOUR);
    expect(appUpdate.value?.version).toBe(NEXT);
    expect(updateDialog.value).toBe(false);
  });

  it("opens again for a newer version, and whenever the user checks", async () => {
    await start(fakeApi().api, 0);
    updateDialog.value = false;
    const newer = fakeApi({ state: "available", version: "99.0.1", current: running, notes: null });
    await start(newer.api, 7 * HOUR);
    expect(updateDialog.value).toBe(true);
    updateDialog.value = false;
    await checkNow();
    expect(updateDialog.value).toBe(true);
  });

  it("does not open for an update that is not newer", async () => {
    await start(fakeApi({ state: "available", version: running, current: running, notes: null }).api);
    expect(updateDialog.value).toBe(false);
  });
});

describe("the download", () => {
  it("does not start a second download while one runs", async () => {
    const { api } = fakeApi();
    let finish: (v: { installed: boolean }) => void = () => {};
    api.download.mockImplementation(() => new Promise((r) => { finish = r; }));
    await start(api);
    const run = startUpdate();
    await startUpdate();
    expect(api.download).toHaveBeenCalledTimes(1);
    finish({ installed: false });
    await run;
  });

  it("marks where it stopped: the check once all bytes were in", async () => {
    const { api } = fakeApi();
    api.download.mockImplementation(async (on) => {
      on({ event: "progress", downloaded: 100, total: 100 });
      throw "The update could not be verified and was not installed.";
    });
    await start(api);
    await startUpdate();
    expect(appUpdate.value!.phase).toEqual({ kind: "failed", message: "The update could not be verified and was not installed.", at: "verify" });
  });
});

describe("the restart", () => {
  it("waits for the farewell where the app shows one, and keeps the notes for after it", async () => {
    const { api } = fakeApi();
    await start(api);
    await startUpdate();
    const unhost = hostFarewell();
    const run = restartNow();
    expect(leaving.value).toBe(NEXT);
    expect(updateDialog.value).toBe(false);
    await Promise.resolve();
    expect(api.restart).not.toHaveBeenCalled();
    farewellDone();
    await run;
    expect(api.restart).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem("localcode.appUpdateNotes")!)).toEqual({ version: NEXT, notes: NOTES });
    unhost();
  });

  it("goes on by itself if the farewell never reports its end", async () => {
    vi.useFakeTimers();
    try {
      const { api } = fakeApi();
      await start(api);
      await startUpdate();
      const unhost = hostFarewell();
      const run = restartNow();
      await vi.advanceTimersByTimeAsync(4000);
      await run;
      expect(api.restart).toHaveBeenCalledTimes(1);
      unhost();
    } finally {
      vi.useRealTimers();
    }
  });

  it("brings the app back when the restart fails", async () => {
    const { api, fail } = fakeApi();
    await start(api);
    await startUpdate();
    const unhost = hostFarewell();
    const run = restartNow();
    farewellDone();
    await run;
    fail("The update could not be installed: access denied.");
    expect(leaving.value).toBeNull();
    unhost();
  });

  it("still restarts from the agent banner after Later on an installed update (macOS, Linux)", async () => {
    const { api } = fakeApi();
    api.download.mockResolvedValue({ installed: true });
    await start(api);
    await startUpdate();
    appUpdate.value = null;
    await restartNow();
    expect(api.restart).toHaveBeenCalledTimes(1);
  });

  it("restarts at once without a farewell to wait for", async () => {
    const { api } = fakeApi();
    await start(api);
    await startUpdate();
    await restartNow();
    expect(api.restart).toHaveBeenCalledTimes(1);
    expect(leaving.value).toBeNull();
  });
});

describe("the first start of a new version", () => {
  const kept = (version: string, notes: string | null) => ({ version, notes });

  it("is a newer version than the one that ran last, with the notes kept at the install", () => {
    expect(updatedFrom("0.2.0", "0.3.0", kept("0.3.0", "- a"), null)).toEqual({ version: "0.3.0", notes: "- a" });
    expect(updatedFrom("0.2.0", "0.3.0", null, null)).toEqual({ version: "0.3.0", notes: null });
    // Notes kept for another version are not this one's.
    expect(updatedFrom("0.2.0", "0.3.0", kept("0.2.5", "- b"), null)).toEqual({ version: "0.3.0", notes: null });
  });

  it("is nothing on a first install, the same version, or an older one", () => {
    expect(updatedFrom(null, "0.3.0", null, null)).toBeNull();
    expect(updatedFrom("0.3.0", "0.3.0", kept("0.3.0", "- a"), null)).toBeNull();
    expect(updatedFrom("0.4.0", "0.3.0", null, null)).toBeNull();
  });

  it("without a record, counts a check that had found exactly this version, with its notes", () => {
    const cache = { at: 1, found: { version: "0.3.0", notes: "- c" } };
    expect(updatedFrom(null, "0.3.0", null, cache)).toEqual({ version: "0.3.0", notes: "- c" });
    expect(updatedFrom(null, "0.3.0", null, { at: 1, found: { version: "0.4.0", notes: null } })).toBeNull();
    expect(updatedFrom(null, "0.3.0", null, { at: 1, found: null })).toBeNull();
  });

  it("is said once: the version is recorded and the kept notes are used up", () => {
    localStorage.setItem("localcode.appVersion", "0.0.1");
    localStorage.setItem("localcode.appUpdateNotes", JSON.stringify({ version: running, notes: "- feat: x" }));
    detectUpdated();
    expect(justUpdated.value).toEqual({ version: running, notes: "- feat: x" });
    expect(localStorage.getItem("localcode.appVersion")).toBe(running);
    expect(localStorage.getItem("localcode.appUpdateNotes")).toBeNull();
    justUpdated.value = null;
    detectUpdated();
    expect(justUpdated.value).toBeNull();
  });

  it("keeps notes for a version still to come and ignores a broken record", () => {
    localStorage.setItem("localcode.appVersion", running);
    localStorage.setItem("localcode.appUpdateNotes", JSON.stringify({ version: "999.0.0", notes: null }));
    detectUpdated();
    expect(localStorage.getItem("localcode.appUpdateNotes")).not.toBeNull();
    localStorage.setItem("localcode.appVersion", "0.0.1");
    localStorage.setItem("localcode.appUpdateNotes", "{not json");
    detectUpdated();
    expect(justUpdated.value).toEqual({ version: running, notes: null });
  });
});

describe("the dialog's words", () => {
  it("groups the commit subjects, drops the housekeeping and raises the first letter", () => {
    expect(formatNotes(NOTES)).toBe("### New\n\n- Calmer chat switching\n\n### Fixed\n\n- The dialog keeps its name");
    expect(formatNotes("- perf!: faster\n- docs: readme\n- odd line")).toBe("### Faster\n\n- Faster\n\n### Docs\n\n- Readme\n\n### Also\n\n- odd line");
  });

  it("leaves notes without types as a list, and has nothing for none", () => {
    expect(formatNotes("- Faster chat switching\n- Fix the export dialog")).toBe("- Faster chat switching\n- Fix the export dialog");
    expect(formatNotes(null)).toBe("");
    expect(formatNotes("- chore: only housekeeping")).toBe("");
  });

  it("cuts the notes after a few items, keeping each group's heading where it starts", () => {
    const md = "### New\n\n- a\n- b\n- c\n\n### Fixed\n\n- d\n- e";
    expect(splitNotes(md, 2)).toEqual({ head: "### New\n\n- a\n- b", rest: "- c\n\n### Fixed\n\n- d\n- e", hidden: 3 });
    expect(splitNotes(md, 3)).toEqual({ head: "### New\n\n- a\n- b\n- c", rest: "### Fixed\n\n- d\n- e", hidden: 2 });
    expect(splitNotes(md, 9)).toEqual({ head: md, rest: "", hidden: 0 });
  });

  it("counts megabytes", () => {
    expect(megabytes(41_630_000)).toBe("41.6 MB");
    expect(amountText(12_400_000, 41_630_000)).toBe("12.4 of 41.6 MB");
    expect(amountText(50_000_000, 41_630_000)).toBe("41.6 of 41.6 MB");
    expect(amountText(3_250_000, null)).toBe("3.3 MB");
  });

  it("places the update on its thread: download, verify, ready", () => {
    expect(threadState({ kind: "available" })).toEqual({ done: 0, current: null, failed: null, grown: 0 });
    expect(threadState({ kind: "downloading", downloaded: 50, total: 100 })).toEqual({ done: 0, current: "download", failed: null, grown: 0.25 });
    expect(threadState({ kind: "downloading", downloaded: 5, total: null })).toEqual({ done: 0, current: "download", failed: null, grown: 0 });
    expect(threadState({ kind: "downloading", downloaded: 100, total: 100 })).toEqual({ done: 1, current: "verify", failed: null, grown: 0.5 });
    expect(threadState({ kind: "installing" })).toEqual({ done: 2, current: "ready", failed: null, grown: 1 });
    expect(threadState({ kind: "ready", installed: false })).toEqual({ done: 3, current: null, failed: null, grown: 1 });
    expect(threadState({ kind: "failed", message: "x", at: "verify" })).toEqual({ done: 1, current: null, failed: "verify", grown: 0.5 });
    expect(threadState({ kind: "failed", message: "x" })).toEqual({ done: 0, current: null, failed: "download", grown: 0 });
  });
});
