// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BATCH_MS, compose, notificationsOn, Notifier, setNotifications, type ChatInfo, type NotifyApi, type NotifyEvent,
} from "./notify";

const CHATS: Record<string, ChatInfo> = {
  a: { title: "Fix the login bug" },
  b: { title: "Write release notes" },
  c: { title: "Port the parser", agent: "Claude Code" },
};
const info = (id: string): ChatInfo => CHATS[id] ?? { title: "" };

/** The plugin, scripted per test. */
function fakeApi(granted = true, answer = true) {
  let click: (id: number) => void = () => {};
  const api = {
    granted: vi.fn(async () => granted),
    request: vi.fn(async () => answer),
    show: vi.fn((_n: { id: number; title: string; body: string }) => {}),
    onClick: vi.fn((cb: (id: number) => void) => { click = cb; }),
  } satisfies NotifyApi;
  return { api, click: (id: number) => click(id) };
}

function setup(opts: { focused?: boolean; enabled?: boolean; granted?: boolean; answer?: boolean } = {}) {
  const { api, click } = fakeApi(opts.granted ?? true, opts.answer ?? true);
  let focused = opts.focused ?? false;
  let enabled = opts.enabled ?? true;
  const open = vi.fn((_id: string) => {});
  const n = new Notifier({ api, enabled: () => enabled, focused: () => focused, info, open });
  return {
    n, api, open, click,
    focus: (v: boolean) => { focused = v; },
    enable: (v: boolean) => { enabled = v; },
    /** Lets the batch window pass and the permission check settle. */
    settle: async () => { await vi.advanceTimersByTimeAsync(BATCH_MS + 10); },
  };
}

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe("what a notification says", () => {
  const one = (e: NotifyEvent) => compose([e], info);

  it("names the chat a finished turn was in", () => {
    expect(one({ kind: "done", chatId: "a" })).toEqual({ title: "LocalCode", body: "Done in Fix the login bug", chatId: "a" });
  });

  it("names the chat or the agent that waits for an answer", () => {
    expect(one({ kind: "waiting", chatId: "a" }).body).toBe("Fix the login bug is waiting for your answer");
    expect(one({ kind: "waiting", chatId: "c" }).body).toBe("Claude Code is waiting for your answer in Port the parser");
  });

  it("sums up several chats in one notification, and a click opens the one that waits", () => {
    expect(compose([{ kind: "done", chatId: "a" }, { kind: "done", chatId: "b" }], info))
      .toEqual({ title: "LocalCode", body: "Done in 2 chats", chatId: "b" });
    expect(compose([{ kind: "waiting", chatId: "a" }, { kind: "waiting", chatId: "b" }], info).body)
      .toBe("2 chats are waiting for your answer");
    expect(compose([{ kind: "done", chatId: "a" }, { kind: "waiting", chatId: "c" }, { kind: "done", chatId: "b" }], info))
      .toEqual({ title: "LocalCode", body: "1 chat is waiting for your answer, 2 done", chatId: "c" });
  });

  it("counts a chat once, with its newest event", () => {
    expect(compose([{ kind: "waiting", chatId: "a" }, { kind: "done", chatId: "a" }], info).body).toBe("Done in Fix the login bug");
    expect(compose([{ kind: "done", chatId: "a" }, { kind: "done", chatId: "a" }], info).body).toBe("Done in Fix the login bug");
  });

  it("keeps titles to one short, clean line", () => {
    const long = { title: `Make the\nbuild \u001b[31mfaster ${"and smaller ".repeat(10)}` };
    const body = compose([{ kind: "done", chatId: "x" }], () => long).body;
    expect(body).not.toMatch(/[\n\u001b]/);
    expect(body.length).toBeLessThanOrEqual("Done in ".length + 60);
    expect(body.endsWith("…")).toBe(true);
    expect(compose([{ kind: "done", chatId: "x" }], () => ({ title: "  " })).body).toBe("Done in New chat");
  });

  it("has no dashes", () => {
    const all = [
      compose([{ kind: "done", chatId: "a" }], info).body,
      compose([{ kind: "waiting", chatId: "c" }], info).body,
      compose([{ kind: "done", chatId: "a" }, { kind: "waiting", chatId: "b" }], info).body,
    ].join(" ");
    expect(all).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("when to notify", () => {
  it("shows one notification when the window is in the background", async () => {
    const t = setup();
    t.n.push({ kind: "done", chatId: "a" });
    await t.settle();
    expect(t.api.show).toHaveBeenCalledTimes(1);
    expect(t.api.show.mock.calls[0][0]).toMatchObject({ title: "LocalCode", body: "Done in Fix the login bug" });
  });

  it("stays quiet while you look at the window", async () => {
    const t = setup({ focused: true });
    t.n.push({ kind: "done", chatId: "a" });
    t.n.push({ kind: "waiting", chatId: "b" });
    await t.settle();
    expect(t.api.show).not.toHaveBeenCalled();
  });

  it("drops the batch when you come back before it goes out", async () => {
    const t = setup();
    t.n.push({ kind: "done", chatId: "a" });
    t.focus(true);
    await t.settle();
    expect(t.api.show).not.toHaveBeenCalled();
  });

  it("stays quiet when turned off", async () => {
    const t = setup({ enabled: false });
    t.n.push({ kind: "done", chatId: "a" });
    await t.settle();
    expect(t.api.show).not.toHaveBeenCalled();
    expect(t.api.granted).not.toHaveBeenCalled();
  });

  it("puts events close together into one notification", async () => {
    const t = setup();
    t.n.push({ kind: "done", chatId: "a" });
    await vi.advanceTimersByTimeAsync(BATCH_MS / 2);
    t.n.push({ kind: "waiting", chatId: "c" });
    t.n.push({ kind: "done", chatId: "b" });
    await t.settle();
    expect(t.api.show).toHaveBeenCalledTimes(1);
    expect(t.api.show.mock.calls[0][0].body).toBe("1 chat is waiting for your answer, 2 done");
    // A later event is news again.
    t.n.push({ kind: "done", chatId: "a" });
    await t.settle();
    expect(t.api.show).toHaveBeenCalledTimes(2);
  });

  it("asks for permission the first time, and not again after a no", async () => {
    const t = setup({ granted: false, answer: false });
    t.n.push({ kind: "done", chatId: "a" });
    await t.settle();
    expect(t.api.request).toHaveBeenCalledTimes(1);
    expect(t.api.show).not.toHaveBeenCalled();
    t.n.push({ kind: "done", chatId: "b" });
    await t.settle();
    expect(t.api.request).toHaveBeenCalledTimes(1);
    expect(t.api.show).not.toHaveBeenCalled();
  });

  it("shows it once permission is given", async () => {
    const t = setup({ granted: false, answer: true });
    t.n.push({ kind: "waiting", chatId: "a" });
    await t.settle();
    expect(t.api.request).toHaveBeenCalledTimes(1);
    expect(t.api.show).toHaveBeenCalledTimes(1);
  });

  it("a failing plugin costs nothing but the notification", async () => {
    const t = setup();
    t.api.show.mockImplementation(() => { throw new Error("no notification server"); });
    t.n.push({ kind: "done", chatId: "a" });
    await expect(t.settle()).resolves.toBeUndefined();
  });

  it("does nothing outside the desktop app", async () => {
    const open = vi.fn();
    const n = new Notifier({ api: null, enabled: () => true, focused: () => false, info, open });
    n.push({ kind: "done", chatId: "a" });
    await vi.advanceTimersByTimeAsync(BATCH_MS + 10);
    expect(open).not.toHaveBeenCalled();
  });
});

describe("a click on a notification", () => {
  it("opens the chat it was about", async () => {
    const t = setup();
    t.n.push({ kind: "waiting", chatId: "c" });
    await t.settle();
    const { id } = t.api.show.mock.calls[0][0];
    t.click(id);
    expect(t.open).toHaveBeenCalledWith("c");
  });

  it("ignores notifications it did not send", () => {
    const t = setup();
    t.click(123456);
    expect(t.open).not.toHaveBeenCalled();
  });
});

describe("the setting", () => {
  it("is on unless turned off, and kept in this window", () => {
    expect(notificationsOn.value).toBe(true);
    setNotifications(false);
    expect(notificationsOn.value).toBe(false);
    expect(localStorage.getItem("localcode.notifications")).toBe("off");
    setNotifications(true);
    expect(localStorage.getItem("localcode.notifications")).toBe("on");
  });
});
