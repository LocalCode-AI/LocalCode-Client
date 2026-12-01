// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { browserInfo, DEMO_TIMES, demoBackend, inTauri, pickBackend, type InstallRequest } from "./backend";
import type { PhaseEvent } from "./flow";

const req: InstallRequest = { mode: "install", dir: "C:\\Users\\you\\AppData\\Local\\LocalCode", desktopShortcut: true };

describe("setup preview", () => {
  it("plays the four phases in order, each running then done", async () => {
    const waited: number[] = [];
    const b = demoBackend("install", browserInfo("0.3.0"), { quit: async () => {}, minimize: async () => {} }, async (ms) => { waited.push(ms); });
    const events: PhaseEvent[] = [];
    await b.install(req, (e) => events.push(e));
    expect(events.map((e) => `${e.phase}:${e.state}`)).toEqual([
      "prepare:running", "prepare:done", "copy:running", "copy:done",
      "shortcuts:running", "shortcuts:done", "done:running", "done:done",
    ]);
    expect(waited).toEqual([DEMO_TIMES.prepare, DEMO_TIMES.copy, DEMO_TIMES.shortcuts, DEMO_TIMES.done]);
  });

  it("is a first install, or an update over an older version that is open until it is closed", async () => {
    const window = { quit: async () => {}, minimize: async () => {} };
    const fresh = demoBackend("install", browserInfo("0.3.0"), window, async () => {});
    expect((await fresh.info()).existing).toBeNull();
    expect(await fresh.appRunning(req.dir)).toBe(false);

    const update = demoBackend("update", browserInfo("0.3.0"), window, async () => {});
    const info = await update.info();
    expect(info.demo).toBe("update");
    expect(info.existing?.version).toBe("0.2.4");
    expect(await update.appRunning(req.dir)).toBe(true);
    await update.closeApp(req.dir);
    expect(await update.appRunning(req.dir)).toBe(false);
  });

  it("never reaches the computer: no command is sent, the folder stays as shown", async () => {
    const tauri = vi.fn();
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke: tauri });
    try {
      const quit = vi.fn(async () => {}), minimize = vi.fn(async () => {});
      const b = demoBackend("update", browserInfo("0.3.0"), { quit, minimize }, async () => {});
      await b.install(req, () => {});
      await b.closeApp(req.dir);
      await b.launch(req.dir);
      expect(await b.chooseDir(req.dir)).toBeNull();
      expect(tauri).not.toHaveBeenCalled();
      // Only the window's own buttons go through.
      await b.quit();
      expect(quit).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("outside the setup's window it is always the preview", async () => {
    expect(inTauri()).toBe(false);
    const { info } = await pickBackend("0.3.0");
    expect(info.demo).toBe("install");
    expect(info.payload).toBe(true);
    // A made-up home: no real user name in a screenshot of the preview.
    expect(info.home).toBe("C:\\Users\\you");
  });
});
