// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version as running } from "../../package.json";

// The update's own UI: the announcement with its notes and thread, the farewell the restart waits
// for, and "What's new" after it. Motion off, so what is drawn is the end state.

const update = await import("../state/update");
const { UpdateDialog, UpdateDialogHost, statusText } = await import("./UpdateDialog");
const { WhatsNew, WhatsNewHost } = await import("./WhatsNew");
const { Farewell } = await import("./Farewell");
const { introShowing } = await import("./Intro");

const NOTES = ["- feat: one", "- feat: two", "- feat: three", "- fix: four", "- fix: five", "- fix: six", "- perf: seven", "- chore: hidden"].join("\n");
let root: HTMLDivElement;

beforeEach(() => {
  document.body.classList.add("no-motion");
  root = document.createElement("div");
  document.body.appendChild(root);
  update.appUpdate.value = null;
  update.updateDialog.value = false;
  update.justUpdated.value = null;
  update.leaving.value = null;
  introShowing.value = false;
});
afterEach(() => {
  render(null, root);
  root.remove();
  document.body.classList.remove("no-motion");
});

const draw = (el: preact.JSX.Element) => act(() => { render(el, root); });
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".update-actions button")].map((b) => b.textContent);
const offer = (phase: import("../state/update").Phase, notes: string | null = NOTES) => ({ version: "0.4.0", notes, phase });

describe("the announcement", () => {
  it("names the version in the display serif, says what stays, and shows the first notes", async () => {
    await draw(<UpdateDialog update={offer({ kind: "available" })} />);
    const dialog = root.querySelector<HTMLElement>("[role=dialog]")!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("LocalCode 0.4.0");
    expect(root.querySelector(".update-title")!.textContent).toBe("LocalCode 0.4.0 is ready");
    expect(root.querySelector(".update-title em")!.textContent).toBe("ready");
    expect(root.querySelector(".update-line")!.textContent).toBe(`You have ${running}. Your chats and settings stay as they are.`);
    const items = () => [...root.querySelectorAll(".update-notes li")].map((li) => li.textContent);
    expect(items()).toEqual(["One", "Two", "Three", "Four", "Five"]);
    expect([...root.querySelectorAll(".update-notes h3:not(.update-label)")].map((h) => h.textContent)).toEqual(["New", "Fixed"]);
    // The rest behind Show all; the housekeeping never.
    const all = root.querySelector<HTMLButtonElement>(".update-all")!;
    expect(all.textContent).toBe("Show all 7");
    await act(() => { all.click(); });
    expect(items()).toEqual(["One", "Two", "Three", "Four", "Five", "Six", "Seven"]);
    expect(root.querySelector(".update-all")).toBeNull();
    expect(buttons()).toEqual(["Later", "Update now"]);
  });

  it("has no notes section without notes and no Show all for a few", async () => {
    await draw(<UpdateDialog update={offer({ kind: "available" }, null)} />);
    expect(root.querySelector(".update-notes")).toBeNull();
    await draw(<UpdateDialog update={offer({ kind: "available" }, "- feat: one")} />);
    expect(root.querySelector(".update-all")).toBeNull();
  });

  it("shows the download on its thread: the running knot, the line grown, the count", async () => {
    await draw(<UpdateDialog update={offer({ kind: "downloading", downloaded: 12_400_000, total: 41_600_000 })} />);
    const nodes = [...root.querySelectorAll(".update-node")].map((n) => n.className.split(" ").find((c) => c.startsWith("is-") && c !== "is-moved"));
    expect(nodes).toEqual(["is-running", "is-waiting", "is-waiting"]);
    const thread = root.querySelector<HTMLElement>(".update-thread")!;
    expect(thread.getAttribute("role")).toBe("progressbar");
    expect(thread.getAttribute("aria-valuenow")).toBe("15");
    expect(root.querySelector(".update-status")!.textContent).toBe("12.4 of 41.6 MB");
    expect([...root.querySelectorAll(".update-steps li")].map((l) => l.textContent)).toEqual(["Download", "Verify", "Ready"]);
    // It goes on in the banner when hidden.
    expect(buttons()).toEqual(["Hide"]);
  });

  it("checks the signature once the bytes are in, then is ready with every step checked", async () => {
    await draw(<UpdateDialog update={offer({ kind: "downloading", downloaded: 10, total: 10 })} />);
    expect(root.querySelector(".update-status")!.textContent).toBe("Checking the signature");
    expect(root.querySelector(".update-steps .is-current")!.textContent).toBe("Verify");
    await draw(<UpdateDialog update={offer({ kind: "ready", installed: false })} />);
    expect(root.querySelectorAll(".update-node.is-done").length).toBe(3);
    expect(root.querySelector(".update-status")!.textContent).toBe("Verified and ready. LocalCode restarts to install it.");
    expect(buttons()).toEqual(["Later", "Restart to update"]);
  });

  it("says plainly where it stopped and offers to try again", async () => {
    const message = "The update could not be verified and was not installed.";
    await draw(<UpdateDialog update={offer({ kind: "failed", message, at: "verify" })} />);
    expect(root.querySelector(".update-node.is-failed")).toBe(root.querySelectorAll(".update-node")[1]);
    const status = root.querySelector(".update-status")!;
    expect(status.textContent).toBe(message);
    expect(status.getAttribute("role")).toBe("alert");
    expect(buttons()).toEqual(["Later", "Try again"]);
  });

  it("words every phase", () => {
    expect(statusText({ kind: "downloading", downloaded: 0, total: null })).toBe("Starting the download");
    expect(statusText({ kind: "downloading", downloaded: 3_250_000, total: null })).toBe("3.3 MB");
    expect(statusText({ kind: "installing" })).toBe("Putting the new version in place");
    expect(statusText({ kind: "ready", installed: true })).toBe("Installed. Restart LocalCode to use it.");
  });

  it("opens over the app when asked, waits for the intro, and closes with Escape, Later or the scrim", async () => {
    update.appUpdate.value = offer({ kind: "available" });
    update.updateDialog.value = true;
    introShowing.value = true;
    await draw(<UpdateDialogHost />);
    expect(root.querySelector(".update-layer")).toBeNull();
    await act(() => { introShowing.value = false; });
    const card = root.querySelector<HTMLElement>(".update-card")!;
    // The card takes the focus, not a button: a key held from typing presses nothing.
    expect(document.activeElement).toBe(card);
    await act(() => { card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(update.updateDialog.value).toBe(false);
    expect(root.querySelector(".update-layer")).toBeNull();
    // The banner stays: Later in the dialog is "not now".
    expect(update.appUpdate.value).not.toBeNull();
    await act(() => { update.updateDialog.value = true; });
    await act(() => { root.querySelector<HTMLElement>(".update-scrim")!.click(); });
    expect(update.updateDialog.value).toBe(false);
  });

  it("closes when the update goes away (Later in the banner)", async () => {
    update.appUpdate.value = offer({ kind: "available" });
    update.updateDialog.value = true;
    await draw(<UpdateDialogHost />);
    await act(() => { update.appUpdate.value = null; });
    expect(update.updateDialog.value).toBe(false);
    expect(root.querySelector(".update-layer")).toBeNull();
  });
});

describe("the farewell", () => {
  it("lets a restart go on at once with motion off, showing the version it updates to", async () => {
    await draw(<Farewell />);
    const api = {
      check: vi.fn(), download: vi.fn(async () => ({ installed: false })), restart: vi.fn(async () => {}),
      discard: vi.fn(), onRestartFailed: vi.fn(),
    };
    await update.initUpdates({ api, autoCheck: false, recover: () => {} });
    update.appUpdate.value = offer({ kind: "ready", installed: false });
    let run!: Promise<void>;
    await act(() => { run = update.restartNow(); });
    await run;
    expect(api.restart).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".farewell-sub")!.textContent).toBe("Updating to 0.4.0");
    expect(root.querySelector(".farewell")!.getAttribute("role")).toBe("status");
    // Back to the app when it could not restart.
    await act(() => { update.leaving.value = null; });
    expect(root.querySelector(".farewell")).toBeNull();
  });
});

describe("What's new", () => {
  it("names the version and lists what changed, once, after the intro", async () => {
    update.justUpdated.value = { version: "0.4.0", notes: "- feat: calmer\n- fix: export" };
    introShowing.value = true;
    await draw(<WhatsNewHost />);
    expect(root.querySelector(".update-layer")).toBeNull();
    await act(() => { introShowing.value = false; });
    expect(root.querySelector(".update-kicker")!.textContent).toBe("Updated to 0.4.0");
    expect(root.querySelector(".update-title")!.textContent).toBe("What's new");
    expect([...root.querySelectorAll(".update-notes li")].map((li) => li.textContent)).toEqual(["Calmer", "Export"]);
    await act(() => { root.querySelector<HTMLButtonElement>(".update-actions .button-primary")!.click(); });
    expect(update.justUpdated.value).toBeNull();
    expect(root.querySelector(".update-layer")).toBeNull();
  });

  it("without notes, leads to the release on GitHub", async () => {
    await draw(<WhatsNew update={{ version: "0.4.0", notes: null }} />);
    expect(root.querySelector(".update-line")!.textContent).toBe("This version came without notes here. Open the release notes");
  });

  it("closes with Escape", async () => {
    update.justUpdated.value = { version: "0.4.0", notes: null };
    await draw(<WhatsNewHost />);
    await act(() => { root.querySelector(".update-card")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(update.justUpdated.value).toBeNull();
  });
});
