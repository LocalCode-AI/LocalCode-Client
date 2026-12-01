// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { version as running } from "../../package.json";
import {
  appUpdate, checkDue, checkNow, CHECK_EVERY_MS, initUpdates, isNewer, later, noteLines, parseCheckCache, progressText, restartNow,
  startUpdate, updateStaged, updateStatus, type CheckResult, type DownloadEvent, type UpdaterApi,
} from "./update";

const NEXT = "99.0.0";
const NOTES = "- Faster chat switching\n- Fix the export dialog";
const available: CheckResult = { state: "available", version: NEXT, current: running, notes: NOTES };

/** The Rust side, scripted per test. */
function fakeApi(result: CheckResult | Error = available) {
  let failed: (message: string) => void = () => {};
  const api = {
    check: vi.fn(async () => { if (result instanceof Error) throw result; return result; }),
    download: vi.fn(async (_on: (e: DownloadEvent) => void) => ({ installed: true })),
    restart: vi.fn(async () => {}),
    discard: vi.fn(async () => {}),
    onRestartFailed: vi.fn((cb: (message: string) => void) => { failed = cb; }),
  } satisfies UpdaterApi;
  return { api, fail: (m: string) => failed(m) };
}

const HOUR = 60 * 60 * 1000;
/** The banner, read without TypeScript's narrowing from an assignment just before. */
const shown = () => appUpdate.value;
const start = (api: UpdaterApi, now = 1_000_000, autoCheck = true, recover = () => {}) => initUpdates({ api, autoCheck, recover, now });

beforeEach(() => {
  localStorage.clear();
  appUpdate.value = null;
  updateStatus.value = { kind: "idle" };
  updateStaged.value = false;
});

describe("when the app checks by itself", () => {
  it("is due without a record, after six hours, or when the clock went backwards", () => {
    expect(CHECK_EVERY_MS).toBe(6 * HOUR);
    expect(checkDue(null, 1000)).toBe(true);
    expect(checkDue({ at: 0, found: null }, 6 * HOUR - 1)).toBe(false);
    expect(checkDue({ at: 0, found: null }, 6 * HOUR)).toBe(true);
    expect(checkDue({ at: 5 * HOUR, found: null }, HOUR)).toBe(true);
  });

  it("reads only a well formed record", () => {
    const found = { version: "0.2.0", notes: null };
    expect(parseCheckCache(JSON.stringify({ at: 5, found }))).toEqual({ at: 5, found });
    expect(parseCheckCache(JSON.stringify({ at: 5, found: null }))).toEqual({ at: 5, found: null });
    expect(parseCheckCache("not json")).toBeNull();
    expect(parseCheckCache(JSON.stringify({ at: "x", found: null }))).toBeNull();
    expect(parseCheckCache(JSON.stringify({ at: 5, found: { version: 2 } }))).toBeNull();
    expect(parseCheckCache(null)).toBeNull();
  });

  it("does not check with the update check turned off", async () => {
    const { api } = fakeApi();
    await start(api, 1, false);
    expect(api.check).not.toHaveBeenCalled();
    expect(appUpdate.value).toBeNull();
  });

  it("checks at start and offers what it found, with its notes", async () => {
    const { api } = fakeApi();
    await start(api);
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(appUpdate.value).toEqual({ version: NEXT, notes: NOTES, phase: { kind: "available" } });
    expect(updateStatus.value).toEqual({ kind: "available", version: NEXT });
  });

  it("checks at most once every six hours, showing what the last check found in between", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    appUpdate.value = null;
    await start(api, 6 * HOUR - 1);
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(shown()?.version).toBe(NEXT);
    await start(api, 6 * HOUR);
    expect(api.check).toHaveBeenCalledTimes(2);
  });

  it("forgets a found update once that version runs", async () => {
    const { api } = fakeApi({ state: "available", version: running, current: running, notes: null });
    await start(api);
    expect(appUpdate.value).toBeNull();
  });

  it("stays quiet when GitHub cannot be reached, and tries again next start", async () => {
    const { api } = fakeApi(new Error("Could not reach GitHub to check for updates. Check your connection and try again."));
    await start(api, 0);
    expect(appUpdate.value).toBeNull();
    expect(updateStatus.value).toEqual({ kind: "idle" });
    await start(api, 1);
    expect(api.check).toHaveBeenCalledTimes(2);
  });

  it("turns the updater off for a build without a key", async () => {
    const { api } = fakeApi({ state: "notSetUp" });
    await start(api);
    expect(appUpdate.value).toBeNull();
    expect(updateStatus.value).toEqual({ kind: "notSetUp" });
  });
});

describe("Later", () => {
  it("hides the banner for this version only", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    later();
    expect(appUpdate.value).toBeNull();
    await start(api, 7 * HOUR);
    expect(api.check).toHaveBeenCalledTimes(2);
    expect(appUpdate.value).toBeNull();
    // Still worth a line in About.
    expect(updateStatus.value).toEqual({ kind: "available", version: NEXT });
    const newer = fakeApi({ ...available, version: "99.0.1" });
    await start(newer.api, 14 * HOUR);
    expect(appUpdate.value?.version).toBe("99.0.1");
  });

  it("is overruled by a check the user asked for", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    later();
    await checkNow();
    expect(appUpdate.value?.version).toBe(NEXT);
  });
});

describe("Check for updates", () => {
  it("says the app is up to date, with its version", async () => {
    const { api } = fakeApi({ state: "upToDate", current: running });
    await start(api, 0, false);
    const checking = checkNow();
    expect(updateStatus.value).toEqual({ kind: "checking" });
    await checking;
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(updateStatus.value).toEqual({ kind: "upToDate", version: running });
  });

  it("says what went wrong, in a plain sentence", async () => {
    const msg = "Could not reach GitHub to check for updates. Check your connection and try again.";
    const { api } = fakeApi(new Error(msg));
    await start(api, 0, false);
    await checkNow();
    expect(updateStatus.value).toEqual({ kind: "error", message: msg });
    expect(appUpdate.value).toBeNull();
  });

  it("leaves an update that is downloading alone", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    appUpdate.value = { ...appUpdate.value!, phase: { kind: "downloading", downloaded: 5, total: 10 } };
    await checkNow();
    expect(appUpdate.value.phase).toEqual({ kind: "downloading", downloaded: 5, total: 10 });
  });
});

describe("the banner's states", () => {
  it("shows the download's progress, then offers the restart once installed", async () => {
    const { api } = fakeApi();
    let finish: (v: { installed: boolean }) => void = () => {};
    let report: (e: DownloadEvent) => void = () => {};
    api.download.mockImplementation((on) => { report = on; return new Promise((r) => { finish = r; }); });
    await start(api);
    const run = startUpdate();
    expect(appUpdate.value!.phase).toEqual({ kind: "downloading", downloaded: 0, total: null });
    report({ event: "progress", downloaded: 42, total: 100 });
    expect(appUpdate.value!.phase).toEqual({ kind: "downloading", downloaded: 42, total: 100 });
    report({ event: "installing" });
    expect(appUpdate.value!.phase).toEqual({ kind: "installing" });
    finish({ installed: true });
    await run;
    expect(appUpdate.value!.phase).toEqual({ kind: "ready", installed: true });
    // The new version's files are in place: the agent must not restart from them under this window.
    expect(updateStaged.value).toBe(true);
  });

  it("on Windows is ready to install at the restart", async () => {
    const { api } = fakeApi();
    api.download.mockResolvedValue({ installed: false });
    await start(api);
    await startUpdate();
    expect(appUpdate.value!.phase).toEqual({ kind: "ready", installed: false });
    expect(updateStaged.value).toBe(false);
  });

  it("says when the update could not be verified", async () => {
    const { api } = fakeApi();
    api.download.mockRejectedValue("The update could not be verified and was not installed.");
    await start(api);
    await startUpdate();
    // It stopped on the thread's first step: the bytes never got as far as the check.
    expect(appUpdate.value!.phase).toEqual({ kind: "failed", message: "The update could not be verified and was not installed.", at: "download" });
  });

  it("restarts through the app, and comes back with the reason when that fails", async () => {
    const { api, fail } = fakeApi();
    const recover = vi.fn();
    await start(api, 0, true, recover);
    await startUpdate();
    await restartNow();
    expect(api.restart).toHaveBeenCalledTimes(1);
    expect(appUpdate.value!.phase).toEqual({ kind: "restarting" });
    fail("The update could not be installed: access denied.");
    expect(appUpdate.value!.phase).toEqual({ kind: "failed", message: "The update could not be installed: access denied.", at: "ready" });
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it("keeps a refused restart on screen", async () => {
    const { api } = fakeApi();
    api.restart.mockRejectedValue("No update is ready. Check for updates again.");
    await start(api);
    await startUpdate();
    await restartNow();
    expect(appUpdate.value!.phase).toEqual({ kind: "failed", message: "No update is ready. Check for updates again.", at: "ready" });
  });

  it("hides a finished download for this session only", async () => {
    const { api } = fakeApi();
    await start(api, 0);
    await startUpdate();
    later();
    expect(appUpdate.value).toBeNull();
    await start(api, 7 * HOUR);
    expect(appUpdate.value?.version).toBe(NEXT);
  });

  it("on Windows lets go of the downloaded installer after Later, and Update downloads it again", async () => {
    const { api } = fakeApi();
    api.download.mockResolvedValue({ installed: false });
    await start(api);
    await startUpdate();
    later();
    expect(api.discard).toHaveBeenCalledTimes(1);
    await checkNow();
    expect(appUpdate.value!.phase).toEqual({ kind: "available" });
    await startUpdate();
    expect(api.download).toHaveBeenCalledTimes(2);
    expect(appUpdate.value!.phase).toEqual({ kind: "ready", installed: false });
  });

  it("keeps what is in place (macOS, Linux) and has nothing to let go of for an offer", async () => {
    const { api } = fakeApi();
    await start(api);
    later();
    await checkNow();
    await startUpdate();
    later();
    expect(api.discard).not.toHaveBeenCalled();
  });
});

describe("helpers", () => {
  it("compares versions", () => {
    expect(isNewer("0.11.0", "0.10.9")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.10.0", "0.10.0")).toBe(false);
    expect(isNewer("v0.9.0", "0.10.0")).toBe(false);
  });

  it("turns the release notes into lines", () => {
    expect(noteLines(NOTES)).toEqual(["Faster chat switching", "Fix the export dialog"]);
    expect(noteLines("* one\r\n\r\n  - two  \nthree")).toEqual(["one", "two", "three"]);
    expect(noteLines(null)).toEqual([]);
    expect(noteLines("  \n")).toEqual([]);
  });

  it("words the progress", () => {
    expect(progressText(0, null)).toBe("");
    expect(progressText(42, 100)).toBe("42%");
    expect(progressText(99.9, 100)).toBe("99%");
    expect(progressText(3_250_000, null)).toBe("3.3 MB");
  });
});
