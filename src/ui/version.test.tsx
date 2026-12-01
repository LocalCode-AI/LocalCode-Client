// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real state, with the bundle's commit set and the "shown" record watched.
const COMMIT = "4f2c9e1ab37d55e0c1d2-dirty";
vi.mock("../state/app", async (real) => ({
  ...(await real<typeof import("../state/app")>()),
  bundledAgentCommit: COMMIT,
  markVersionNoticeShown: vi.fn(),
}));

// The updater's own logic is tested in state/update.test.ts; here only what About shows and asks.
vi.mock("../state/update", async (real) => ({
  ...(await real<typeof import("../state/update")>()),
  checkNow: vi.fn(),
}));

const app = await import("../state/app");
const update = await import("../state/update");
const { Banners } = await import("./Banner");
const { Settings } = await import("./Settings");
const pkg = await import("../../package.json");

const NOTICE = "This app was built for LocalCode 0.11.0, and the agent is 0.10.2. Some features may not work.";
let root: HTMLDivElement;
beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.versionNotice.value = null;
  app.agentVersions.value = { running: null, expected: null };
  vi.mocked(app.markVersionNoticeShown).mockClear();
});

describe("the agent version notice", () => {
  it("is a quiet banner with the agent's text that goes away on Dismiss", async () => {
    app.versionNotice.value = NOTICE;
    await act(() => { render(<Banners />, root); });
    const banner = root.querySelector(".banner-version")!;
    expect(banner.classList.contains("banner-info")).toBe(true);
    expect(banner.querySelector(".banner-text")!.textContent).toBe(NOTICE);
    await act(() => { banner.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!.click(); });
    expect(app.versionNotice.value).toBeNull();
    expect(root.querySelector(".banner-version")).toBeNull();
  });

  it("counts as shown once it is on screen, and only then", async () => {
    await act(() => { render(<Banners />, root); });
    expect(app.markVersionNoticeShown).not.toHaveBeenCalled();
    await act(() => { app.versionNotice.value = NOTICE; });
    expect(root.querySelector(".banner-version")).not.toBeNull();
    expect(app.markVersionNoticeShown).toHaveBeenCalledTimes(1);
    // Drawn again by another render, it is still the same notice.
    await act(() => { app.serverDown.value = true; });
    expect(app.markVersionNoticeShown).toHaveBeenCalledTimes(1);
    await act(() => { app.serverDown.value = false; });
  });
});

describe("Settings, About", () => {
  it("names the app's and the agent's versions, and the notice while it is set", async () => {
    app.agentVersions.value = { running: "0.10.2", expected: "0.11.0" };
    app.versionNotice.value = NOTICE;
    await act(() => { render(<Settings />, root); });
    const about = root.querySelector<HTMLElement>('[aria-label="About"]')!;
    const rows = [...about.querySelectorAll(".set-row:not(.about-update)")].map((r) => [r.querySelector(".set-label")!.textContent, r.querySelector(".set-value")!.textContent]);
    expect(rows).toEqual([
      ["LocalCode Desktop", pkg.version], ["Agent", "0.10.2, built for 0.11.0"], ["Agent commit", "4f2c9e1 (local build)"],
    ]);
    expect(about.querySelectorAll(".set-row")[2].querySelector(".set-value")!.getAttribute("title")).toBe(COMMIT);
    expect(about.querySelector(".set-note")!.textContent).toBe(NOTICE);
    // Read there, the notice has been seen too.
    expect(app.markVersionNoticeShown).toHaveBeenCalled();
  });

  it("says when the agent's version is not known yet", async () => {
    await act(() => { render(<Settings />, root); });
    const about = root.querySelector<HTMLElement>('[aria-label="About"]')!;
    expect(about.querySelectorAll(".set-row")[1].querySelector(".set-value")!.textContent).toBe("Not known yet");
    expect(about.querySelector(".set-note")).toBeNull();
  });
});

describe("Settings, About, updates", () => {
  const about = () => root.querySelector<HTMLElement>('[aria-label="About"]')!;
  const row = () => about().querySelector<HTMLElement>(".about-update")!;
  afterEach(() => { update.updateStatus.value = { kind: "idle" }; });

  it("says whether the app is up to date, or which version is available", async () => {
    update.updateStatus.value = { kind: "upToDate", version: pkg.version };
    await act(() => { render(<Settings />, root); });
    expect(row().querySelector(".set-label")!.textContent).toBe("Updates");
    expect(row().querySelector(".set-hint")!.textContent).toBe(`LocalCode is up to date (v${pkg.version})`);
    await act(() => { update.updateStatus.value = { kind: "available", version: "0.1.1" }; });
    expect(row().querySelector(".set-hint")!.textContent).toBe("v0.1.1 is available");
  });

  it("checks for updates when asked, and shows that it is checking", async () => {
    await act(() => { render(<Settings />, root); });
    const button = row().querySelector<HTMLButtonElement>("button")!;
    expect(button.textContent).toBe("Check for updates");
    await act(() => { button.click(); });
    expect(update.checkNow).toHaveBeenCalledTimes(1);
    await act(() => { update.updateStatus.value = { kind: "checking" }; });
    expect(button.textContent).toBe("Checking");
    expect(button.disabled).toBe(true);
  });

  it("says what went wrong with a check", async () => {
    update.updateStatus.value = { kind: "error", message: "Could not reach GitHub to check for updates. Check your connection and try again." };
    await act(() => { render(<Settings />, root); });
    expect(row().querySelector(".set-error")!.textContent).toBe("Could not reach GitHub to check for updates. Check your connection and try again.");
  });

  it("has no button in a build without updates", async () => {
    update.updateStatus.value = { kind: "notSetUp" };
    await act(() => { render(<Settings />, root); });
    expect(row().querySelector(".set-hint")!.textContent).toBe("Updates are not set up for this build.");
    expect(row().querySelector("button")).toBeNull();
  });
});
