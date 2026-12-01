// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserInfo, demoBackend, type Backend } from "./backend";
import type { Info } from "./flow";
import { Setup } from "./Setup";

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
  document.querySelectorAll(".view-out").forEach((el) => el.remove());
});

const flush = async (n = 30) => {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!;

function setup(kind: "install" | "update", extra: Partial<Backend> = {}) {
  const window = { quit: vi.fn(async () => {}), minimize: vi.fn(async () => {}) };
  const backend: Backend = { ...demoBackend(kind, browserInfo("0.3.0"), window, async () => {}), ...extra };
  return { backend, window };
}

async function open(backend: Backend) {
  const info: Info = await backend.info();
  await act(() => render(<Setup backend={backend} info={info} />, host));
}

describe("setup window", () => {
  it("welcomes a first install and installs on its thread, then opens the app and closes", async () => {
    const { backend, window } = setup("install");
    const launch = vi.spyOn(backend, "launch");
    await open(backend);
    expect(host.querySelector("h1")?.textContent).toBe("Welcome to LocalCode");
    expect(text()).toContain("preview");
    await act(() => button("Install").click());
    await flush();
    expect(launch).toHaveBeenCalledWith("C:\\Users\\you\\AppData\\Local\\LocalCode");
    expect(host.querySelector("h1")?.textContent).toBe("LocalCode is ready.");
    expect(window.quit).toHaveBeenCalledOnce();
  });

  it("starts with Enter, and goes back from the options with Esc", async () => {
    const { backend } = setup("install");
    const install = vi.spyOn(backend, "install");
    await open(backend);
    await act(() => button("Options").click());
    await flush(2);
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await flush(2);
    expect(host.querySelector("h1")?.textContent).toBe("Welcome to LocalCode");
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); });
    await flush();
    expect(install).toHaveBeenCalledOnce();
  });

  it("shows the four phases with their knots while it installs", async () => {
    let release!: () => void;
    const { backend } = setup("install", {
      install: async (_req, onPhase) => {
        onPhase({ phase: "prepare", state: "running" });
        onPhase({ phase: "prepare", state: "done" });
        onPhase({ phase: "copy", state: "running" });
        await new Promise<void>((r) => { release = r; });
      },
    });
    await open(backend);
    await act(() => button("Install").click());
    await flush(5);
    const steps = [...host.querySelectorAll(".st")];
    expect(steps.map((s) => s.className)).toEqual(["st is-done", "st is-running", "st is-pending", "st is-pending"]);
    expect(steps[1].textContent).toContain("Copying files to ~\\AppData\\Local\\LocalCode");
    // The window cannot be closed halfway through the copy.
    expect((host.querySelector(".win-close") as HTMLButtonElement).disabled).toBe(true);
    release();
  });

  it("asks to close an open app before it updates, and says what it will do", async () => {
    const { backend } = setup("update");
    const close = vi.spyOn(backend, "closeApp");
    await open(backend);
    expect(host.querySelector("h1")?.textContent).toBe("A new version is here");
    expect(text()).toContain("You have 0.2.4 installed");
    await act(() => button("Update to 0.3.0").click());
    await flush(3);
    expect(host.querySelector(".wait-card")).not.toBeNull();
    expect(text()).toContain("LocalCode is open");
    await act(() => button("Close LocalCode").click());
    await flush();
    expect(close).toHaveBeenCalledOnce();
    expect(host.querySelector("h1")?.textContent).toBe("LocalCode is ready.");
  });

  it("shows a failure on its knot with a way to try again", async () => {
    let tries = 0;
    const { backend } = setup("install", {
      install: async (_req, onPhase) => {
        tries++;
        onPhase({ phase: "prepare", state: "running" });
        onPhase({ phase: "prepare", state: "failed", detail: "This setup is damaged. Download it again." });
        throw new Error("This setup is damaged. Download it again.");
      },
    });
    await open(backend);
    await act(() => button("Install").click());
    await flush();
    expect(host.querySelector(".st.is-failed")?.textContent).toContain("This setup is damaged");
    await act(() => button("Try again").click());
    await flush();
    expect(tries).toBe(2);
  });

  it("offers the options before it starts: no desktop shortcut, and no start when done", async () => {
    const { backend } = setup("install");
    const install = vi.spyOn(backend, "install");
    const launch = vi.spyOn(backend, "launch");
    await open(backend);
    await act(() => button("Options").click());
    await flush(2);
    expect(host.querySelector("h1")?.textContent).toBe("Options");
    expect(text()).toContain("~\\AppData\\Local\\LocalCode");
    const switches = [...host.querySelectorAll<HTMLButtonElement>("[role=switch]")];
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual(["true", "true"]);
    await act(() => { switches[0].click(); switches[1].click(); });
    await act(() => button("Install").click());
    await flush();
    expect(install.mock.calls[0][0]).toMatchObject({ mode: "install", desktopShortcut: false });
    expect(launch).not.toHaveBeenCalled();
    expect(text()).toContain("Open LocalCode");
  });
});
