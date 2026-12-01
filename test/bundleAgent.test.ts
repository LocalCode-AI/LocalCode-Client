import { describe, expect, it } from "vitest";
import { hostTarget, nodePlan, parseShasums, pinnedSha } from "../scripts/bundle-agent.mjs";

const SUM_A = "a".repeat(64);
const SUM_B = "0123456789abcdef".repeat(4);

describe("parseShasums", () => {
  it("maps each file name to its digest", () => {
    const sums = parseShasums(`${SUM_A}  node-v24.22.3-win-x64.zip\n${SUM_B}  node-v24.22.3-linux-x64.tar.gz\n`);
    expect(sums.get("node-v24.22.3-win-x64.zip")).toBe(SUM_A);
    expect(sums.get("node-v24.22.3-linux-x64.tar.gz")).toBe(SUM_B);
    expect(sums.size).toBe(2);
  });

  it("takes CRLF, binary-mode stars and upper case, and skips junk lines", () => {
    const sums = parseShasums(`\r\n${SUM_B.toUpperCase()} *node.tar.gz\r\nnot a sum line\r\n${"f".repeat(63)}  short.zip\r\n`);
    expect([...sums]).toEqual([["node.tar.gz", SUM_B]]);
  });
});

describe("nodePlan", () => {
  it("uses the zip and node.exe on Windows", () => {
    expect(nodePlan("x86_64-pc-windows-msvc", "24.22.3")).toEqual({
      binary: "node.exe",
      combine: null,
      archives: [{ platform: "win-x64", name: "node-v24.22.3-win-x64.zip", dir: "node-v24.22.3-win-x64", member: "node-v24.22.3-win-x64/node.exe" }],
    });
    expect(nodePlan("aarch64-pc-windows-msvc", "24.22.3").archives[0].name).toBe("node-v24.22.3-win-arm64.zip");
  });

  it("uses the tar.gz and bin/node on Linux and macOS", () => {
    expect(nodePlan("x86_64-unknown-linux-gnu", "24.22.3").archives).toEqual([
      { platform: "linux-x64", name: "node-v24.22.3-linux-x64.tar.gz", dir: "node-v24.22.3-linux-x64", member: "node-v24.22.3-linux-x64/bin/node" },
    ]);
    expect(nodePlan("aarch64-unknown-linux-gnu", "24.22.3").archives[0].name).toBe("node-v24.22.3-linux-arm64.tar.gz");
    expect(nodePlan("aarch64-apple-darwin", "24.22.3").archives[0].name).toBe("node-v24.22.3-darwin-arm64.tar.gz");
    expect(nodePlan("x86_64-apple-darwin", "24.22.3")).toMatchObject({ binary: "node", combine: null });
  });

  it("joins both macOS binaries with lipo for a universal build", () => {
    const plan = nodePlan("universal-apple-darwin", "24.22.3");
    expect(plan.binary).toBe("node");
    expect(plan.combine).toBe("lipo");
    expect(plan.archives.map((a) => a.name)).toEqual(["node-v24.22.3-darwin-arm64.tar.gz", "node-v24.22.3-darwin-x64.tar.gz"]);
  });

  it("refuses a target Node has no build for", () => {
    expect(() => nodePlan("i686-pc-windows-msvc", "24.22.3")).toThrow(/i686-pc-windows-msvc/);
  });
});

describe("hostTarget", () => {
  it("names the Rust triple of the machine running the script", () => {
    expect(hostTarget("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(hostTarget("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(hostTarget("linux", "x64")).toBe("x86_64-unknown-linux-gnu");
    expect(() => hostTarget("freebsd", "x64")).toThrow(/--target/);
  });
});

describe("pinnedSha", () => {
  const archive = nodePlan("x86_64-pc-windows-msvc", "24.22.3").archives[0];
  const pins = { "win-x64": SUM_A };

  it("takes the pinned digest when SHASUMS256.txt agrees", () => {
    expect(pinnedSha(pins, archive, new Map([[archive.name, SUM_A]]))).toBe(SUM_A);
    expect(pinnedSha({ "win-x64": SUM_A.toUpperCase() }, archive, new Map([[archive.name, SUM_A]]))).toBe(SUM_A);
  });

  it("fails when the platform has no pin", () => {
    const arm = nodePlan("aarch64-pc-windows-msvc", "24.22.3").archives[0];
    expect(() => pinnedSha(pins, arm, new Map([[arm.name, SUM_B]]))).toThrow(/win-arm64.*agent-version\.json/);
  });

  it("fails when SHASUMS256.txt disagrees with the pin or lacks the file", () => {
    expect(() => pinnedSha(pins, archive, new Map([[archive.name, SUM_B]]))).toThrow(/does not match/);
    expect(() => pinnedSha(pins, archive, new Map())).toThrow(/no entry/);
  });
});
