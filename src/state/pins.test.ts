// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSummary } from "../acp/types";

const KEY = "localcode.pinned";
const chat = (id: string): ChatSummary => ({ id, title: id, cwd: "/p", mode: "build", updatedAt: 0 });

/** A fresh copy of the module, so it reads the store again. */
async function load() {
  vi.resetModules();
  const app = await import("./app");
  const pins = await import("./pins");
  return { app, pins };
}

beforeEach(() => { localStorage.clear(); });

describe("pinned chats", () => {
  it("pins, unpins and toggles, newest pin first, and keeps them in localStorage", async () => {
    const { pins } = await load();
    expect(pins.pinned.value).toEqual([]);
    pins.pin("a");
    pins.pin("b");
    pins.pin("a");
    expect(pins.pinned.value).toEqual(["b", "a"]);
    expect(pins.isPinned("a")).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(["b", "a"]);
    pins.unpin("b");
    expect(pins.pinned.value).toEqual(["a"]);
    pins.togglePin("a");
    pins.togglePin("c");
    expect(pins.pinned.value).toEqual(["c"]);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(["c"]);
  });

  it("starts with what was kept, and ignores a store it cannot read", async () => {
    localStorage.setItem(KEY, JSON.stringify(["x", 3, "y", "x"]));
    expect((await load()).pins.pinned.value).toEqual(["x", "y"]);
    localStorage.setItem(KEY, "{not json");
    expect((await load()).pins.pinned.value).toEqual([]);
    localStorage.setItem(KEY, JSON.stringify({ a: 1 }));
    expect((await load()).pins.pinned.value).toEqual([]);
  });

  it("works without storage at all", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      const { pins } = await load();
      expect(pins.pinned.value).toEqual([]);
      pins.pin("a");
      expect(pins.pinned.value).toEqual(["a"]);
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it("drops pins of chats that are gone once the chat list is loaded, never while it is empty", async () => {
    localStorage.setItem(KEY, JSON.stringify(["a", "gone", "b"]));
    const { app, pins } = await load();
    // Before the agent answered, the list is empty: nothing is pruned.
    app.chats.value = [];
    app.booted.value = true;
    expect(pins.pinned.value).toEqual(["a", "gone", "b"]);
    app.booted.value = false;
    // A list before the start finished does not count either.
    app.chats.value = [chat("a")];
    expect(pins.pinned.value).toEqual(["a", "gone", "b"]);
    app.chats.value = [chat("a"), chat("b")];
    app.booted.value = true;
    expect(pins.pinned.value).toEqual(["a", "b"]);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(["a", "b"]);
    // A chat deleted later loses its pin with the next list.
    app.chats.value = [chat("b")];
    expect(pins.pinned.value).toEqual(["b"]);
  });

  it("prunePins keeps only the ids it is given, in their pinned order", async () => {
    const { pins } = await load();
    pins.pin("a"); pins.pin("b"); pins.pin("c");
    pins.prunePins(["a", "c", "z"]);
    expect(pins.pinned.value).toEqual(["c", "a"]);
  });
});
