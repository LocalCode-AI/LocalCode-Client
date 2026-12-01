// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const app = await import("../state/app");
const update = await import("../state/update");
const { Banners } = await import("./Banner");

const MISSING = "Could not find the LocalCode agent. Install it with `npm i -g localcode-agent`, or set LOCALCODE_AGENT_JS.";
let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  app.chats.value = [];
  update.appUpdate.value = null;
  update.updateStaged.value = false;
});

const show = () => act(() => { render(<Banners />, root); });

describe("the agent banner", () => {
  it("leads with the backend's reason, the install command in the code font", async () => {
    app.agentStatus.value = { running: false, error: MISSING };
    await show();
    const text = root.querySelector(".banner-text")!.textContent;
    expect(text).toBe("Could not find the LocalCode agent. Install it with npm i -g localcode-agent, or set LOCALCODE_AGENT_JS. Restart it to go on.");
    expect(root.querySelector(".banner-code")?.textContent).toBe("npm i -g localcode-agent");
  });

  it("only promises kept chats when there are some", async () => {
    app.chats.value = [{ id: "c", title: "t", cwd: "/p", mode: "build", updatedAt: 0 }];
    app.agentStatus.value = { running: false, error: "The LocalCode agent exited with code 1" };
    await show();
    expect(root.querySelector(".banner-text")!.textContent).toBe("The LocalCode agent exited with code 1. Your chats are kept. Restart it to go on.");
  });
});

describe("the agent banner after a staged update", () => {
  it("asks for the app's restart instead of starting the new version's agent under this window", async () => {
    update.updateStaged.value = true;
    app.agentStatus.value = { running: false, error: "LocalCode was updated. Restart it to finish the update." };
    await show();
    const banner = root.querySelector(".banner-agent")!;
    expect(banner.querySelector(".banner-text")!.textContent).toBe("LocalCode was updated. Restart it to finish the update.");
    expect([...banner.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Restart now"]);
  });
});

describe("the update banner", () => {
  const NOTES = "- Faster chat switching\n- Fix the export dialog";
  const offer = (phase: import("../state/update").Phase) => { update.appUpdate.value = { version: "0.1.1", notes: NOTES, phase }; };
  const text = () => root.querySelector(".banner-update .banner-text")!.textContent;
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".banner-update button")].map((b) => b.textContent);

  it("offers the version with Update and Later, and What's new opens the announcement", async () => {
    offer({ kind: "available" });
    await show();
    expect(text()).toBe("LocalCode v0.1.1 is available.");
    expect(buttons()).toEqual(["What's new", "Update", "Later"]);
    const toggle = root.querySelector<HTMLButtonElement>(".banner-toggle")!;
    expect(toggle.getAttribute("aria-haspopup")).toBe("dialog");
    await act(() => { toggle.click(); });
    expect(update.updateDialog.value).toBe(true);
    update.updateDialog.value = false;
  });

  it("starts the update in the announcement, where the download shows on its thread", async () => {
    offer({ kind: "available" });
    await show();
    const updateButton = [...root.querySelectorAll<HTMLButtonElement>(".banner-update button")].find((b) => b.textContent === "Update")!;
    await act(() => { updateButton.click(); });
    expect(update.updateDialog.value).toBe(true);
    update.updateDialog.value = false;
  });

  it("has no What's new without notes", async () => {
    update.appUpdate.value = { version: "0.1.1", notes: null, phase: { kind: "available" } };
    await show();
    expect(buttons()).toEqual(["Update", "Later"]);
  });

  it("shows the download's progress as a line and a number", async () => {
    offer({ kind: "downloading", downloaded: 42, total: 100 });
    await show();
    expect(text()).toBe("Downloading LocalCode v0.1.1 (42%)");
    const bar = root.querySelector<HTMLElement>(".banner-progress")!;
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.querySelector<HTMLElement>(".banner-progress-fill")!.style.transform).toBe("scaleX(0.42)");
    expect(buttons()).toEqual(["What's new"]);
  });

  it("offers the restart once the update is installed, or ready to install on Windows", async () => {
    offer({ kind: "ready", installed: true });
    await show();
    expect(text()).toBe("LocalCode v0.1.1 is installed. Restart to use it.");
    expect(buttons()).toEqual(["What's new", "Restart now", "Later"]);
    await act(() => { offer({ kind: "ready", installed: false }); });
    expect(text()).toBe("LocalCode v0.1.1 is ready. Restart to install it.");
  });

  it("says why it failed and offers to try again", async () => {
    offer({ kind: "failed", message: "The update could not be verified and was not installed." });
    await show();
    expect(root.querySelector(".banner-update")!.classList.contains("banner-error")).toBe(true);
    expect(text()).toBe("The update could not be verified and was not installed.");
    expect(buttons()).toEqual(["What's new", "Try again", "Later"]);
  });

  it("goes away on Later", async () => {
    offer({ kind: "available" });
    await show();
    const laterButton = [...root.querySelectorAll<HTMLButtonElement>(".banner-update button")].find((b) => b.textContent === "Later")!;
    await act(() => { laterButton.click(); });
    expect(update.appUpdate.value).toBeNull();
    expect(root.querySelector(".banner-update")).toBeNull();
  });
});
