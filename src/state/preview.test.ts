// @vitest-environment jsdom
// The preview's rules: which addresses it shows (this computer only), how it sits beside the chats,
// what it finds in a command's output, and the window's content policy that backs it up.
import { describe, expect, it } from "vitest";
import {
  CHATS_MIN_PX, findAddresses, frameAddress, jobAddress, PREVIEW_MIN_PX, previewAddress, previewLayout, readKept,
} from "./preview";

const CONF = Object.values(import.meta.glob("../../src-tauri/tauri.conf.json", { query: "?raw", import: "default", eager: true }))[0] as string;

const url = (s: string, own = "http://tauri.localhost") => {
  const r = previewAddress(s, own);
  return "url" in r ? r.url : `refused: ${r.error}`;
};

describe("addresses the preview shows", () => {
  it("takes this computer on any port, over http or https, and fills in what is left out", () => {
    expect(url("http://localhost:5173/")).toBe("http://localhost:5173/");
    expect(url("localhost:5173")).toBe("http://localhost:5173/");
    expect(url("5173")).toBe("http://localhost:5173/");
    expect(url("127.0.0.1:8000/docs?x=1#top")).toBe("http://127.0.0.1:8000/docs?x=1#top");
    expect(url("https://localhost:8443")).toBe("https://localhost:8443/");
    expect(url("http://[::1]:3000/app")).toBe("http://[::1]:3000/app");
    expect(url("  LOCALHOST:3000  ")).toBe("http://localhost:3000/");
    expect(url("http://localhost")).toBe("http://localhost/");
  });

  it("refuses every other computer, however the address is dressed up", () => {
    for (const bad of [
      "https://example.com", "example.com:3000", "http://192.168.1.5:3000", "http://10.0.0.1", "http://localhost.evil.com",
      "http://localhost@evil.com", "http://evil.com#@localhost", "http://evil.com/?localhost", "http://127.0.0.2:3000",
      "http://0.0.0.0:8000", "http://tauri.localhost/", "http://ipc.localhost/", "http://asset.localhost/x", "http://sub.localhost:3000",
      "http://[::2]:3000", "http://[::ffff:7f00:1]:3000",
    ]) {
      expect(url(bad), bad).toMatch(/^refused: Only addresses on this computer/);
    }
  });

  it("refuses other kinds of address, credentials, port 0 and LocalCode's own page", () => {
    expect(url("file:///C:/x.html")).toMatch(/^refused: Only http and https/);
    expect(url("javascript:alert(1)")).toMatch(/^refused/);
    expect(url("data:text/html,<p>x")).toMatch(/^refused/);
    expect(url("ftp://localhost/")).toMatch(/^refused: Only http and https/);
    expect(url("http://user:pw@localhost:3000")).toMatch(/^refused: Addresses with a user name/);
    expect(url("http://localhost:0")).toMatch(/^refused: No server listens on port 0/);
    expect(url("http://localhost:99999")).toMatch(/^refused: That is not an address/);
    expect(url("http://localhost:1420/", "http://localhost:1420")).toBe("refused: That is LocalCode itself.");
    // In development the app is a page on this computer: none of its names for that port opens.
    expect(url("http://127.0.0.1:1420/", "http://localhost:1420")).toBe("refused: That is LocalCode itself.");
    expect(url("http://[::1]:1420/x", "http://localhost:1420")).toBe("refused: That is LocalCode itself.");
    expect(url("http://localhost:1421/", "http://localhost:1420")).toBe("http://localhost:1421/");
    expect(url("")).toMatch(/^refused: Type an address/);
  });

  it("frames [::1] as localhost, which the window's policy can name", () => {
    expect(frameAddress("http://[::1]:3000/a?b")).toBe("http://localhost:3000/a?b");
    expect(frameAddress("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000/");
  });
});

describe("the window's content policy", () => {
  const policies = () => {
    const conf = JSON.parse(CONF) as { app: { security: { csp: string; devCsp: string } } };
    return [conf.app.security.csp, conf.app.security.devCsp];
  };
  const directive = (csp: string, name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";

  it("lets frames show this computer only, in the app and in development", () => {
    for (const csp of policies()) {
      expect(directive(csp, "frame-src")).toBe("frame-src http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*");
      // No wildcard host, no scheme on its own, nothing that would reach the app's own protocols.
      expect(directive(csp, "frame-src")).not.toMatch(/\s\*(\s|$)|\*\.|https?:(\s|$)|tauri|ipc|asset|data:|blob:/);
      expect(directive(csp, "default-src")).toBe("default-src 'self'");
    }
  });
});

describe("how the panel sits", () => {
  it("keeps its width while the chats keep their room, then gives way, then covers them", () => {
    expect(previewLayout(1600, 248, 480)).toEqual({ width: 480, cover: false });
    expect(previewLayout(1100, 248, 480)).toEqual({ width: 1100 - 248 - CHATS_MIN_PX, cover: false });
    expect(previewLayout(900, 248, 480)).toEqual({ width: 900 - 248, cover: true });
    expect(previewLayout(900, 0, 480)).toEqual({ width: 480, cover: false });
    // Never narrower than its smallest width beside the chats.
    expect(previewLayout(248 + CHATS_MIN_PX + PREVIEW_MIN_PX, 248, 1000).width).toBe(PREVIEW_MIN_PX);
    expect(previewLayout(248 + CHATS_MIN_PX + PREVIEW_MIN_PX - 1, 248, 1000).cover).toBe(true);
  });
});

describe("a command's address", () => {
  it("is what the agent found, else the first one in its output, while it runs", () => {
    expect(jobAddress({ state: "running", urls: ["http://localhost:5173/"] }, null)).toBe("http://localhost:5173/");
    expect(jobAddress({ state: "running" }, "  ➜  Local:   http://localhost:4321/\n")).toBe("http://localhost:4321/");
    expect(jobAddress({ state: "exited", urls: ["http://localhost:5173/"] }, null)).toBeNull();
    expect(jobAddress({ state: "running" }, "no address")).toBeNull();
    // Whatever the agent says, only this computer.
    expect(jobAddress({ state: "running", urls: ["https://evil.example/"] }, null)).toBeNull();
  });

  it("reads a server listening everywhere as localhost and takes nothing else", () => {
    expect(findAddresses("Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)")).toEqual(["http://localhost:8000/"]);
    expect(findAddresses("http://localhost:3000, http://localhost:3000 and http://[::]:4000.")).toEqual(["http://localhost:3000/", "http://localhost:4000/"]);
    expect(findAddresses("http://localhost.evil.com/ http://localhostx/ https://example.com")).toEqual([]);
  });
});

describe("what a reload brings back", () => {
  it("takes back only a source of the right shape", () => {
    expect(readKept(null)).toBeNull();
    expect(readKept("not json")).toBeNull();
    expect(readKept(JSON.stringify({ source: { kind: "shell", cmd: "x" } }))).toBeNull();
    expect(readKept(JSON.stringify({ source: { kind: "file", chatId: "c", path: "" } }))).toBeNull();
    expect(readKept(JSON.stringify({ source: { kind: "address", url: "http://localhost:5173/", job: { chatId: 1 } }, size: "huge" })))
      .toEqual({ source: { kind: "address", url: "http://localhost:5173/" }, size: "wide" });
    expect(readKept(JSON.stringify({ source: { kind: "file", chatId: "c", path: "/p/index.html", extra: 1 }, size: "phone" })))
      .toEqual({ source: { kind: "file", chatId: "c", path: "/p/index.html" }, size: "phone" });
  });
});

describe("a step's file", () => {
  it("is its first location, else the file its diff changes", async () => {
    const { applyUpdate, emptyChat } = await import("./chat");
    let s = applyUpdate(emptyChat(), { sessionUpdate: "tool_call", toolCallId: "a", title: "Read index.html", kind: "read", locations: [{ path: "/p/index.html" }] });
    s = applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "b", title: "Write x", kind: "edit", content: [{ type: "diff", path: "/p/x.svg", oldText: null, newText: "<svg/>" }] });
    s = applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "c", title: "Run", kind: "execute" });
    s = applyUpdate(s, { sessionUpdate: "tool_call_update", toolCallId: "c", locations: [{ path: "/p/later.md" }] });
    expect(s.items.map((i) => (i.type === "tool" ? i.path : null))).toEqual(["/p/index.html", "/p/x.svg", "/p/later.md"]);
  });
});
