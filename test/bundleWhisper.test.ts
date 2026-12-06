import { describe, expect, it } from "vitest";
import { hostTarget, keep, MODEL, PINS, whisperPlan } from "../scripts/bundle-whisper.mjs";

describe("bundle-whisper", () => {
  it("takes prebuilt whisper.cpp on Windows and Linux and builds it on macOS", () => {
    expect(whisperPlan("x86_64-pc-windows-msvc")).toEqual({ kind: "zip", archive: "whisper-bin-x64.zip", exe: "whisper-server.exe" });
    expect(whisperPlan("aarch64-pc-windows-msvc").kind).toBe("zip");
    expect(whisperPlan("x86_64-unknown-linux-gnu")).toEqual({ kind: "tar", archive: "whisper-bin-ubuntu-x64.tar.gz", exe: "whisper-server" });
    expect(whisperPlan("universal-apple-darwin")).toEqual({ kind: "source", arch: "arm64;x86_64", exe: "whisper-server" });
    expect(() => whisperPlan("riscv64-unknown-linux-gnu")).toThrow(/No whisper.cpp build/);
  });

  it("pins every file it downloads, the model included", () => {
    for (const name of ["whisper-bin-x64.zip", "whisper-bin-ubuntu-x64.tar.gz", "whisper-bin-ubuntu-arm64.tar.gz", "whisper-bin-win-cpu-arm64.zip", "LICENSE", MODEL]) {
      expect(PINS[name]).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(Object.keys(PINS).some((k) => k.startsWith("whisper.cpp-") && k.endsWith(".tar.gz"))).toBe(true);
  });

  it("keeps the server and the whisper and ggml libraries, nothing else of the archive", () => {
    for (const f of ["Release/whisper-server.exe", "Release/whisper.dll", "Release/ggml-cpu-haswell.dll", "x/whisper-server", "x/libwhisper.so.1", "x/libggml-base.so.1.0.0", "x/libggml-cpu-zen4.so"]) {
      expect(keep(f), f).toBe(true);
    }
    for (const f of ["Release/whisper-cli.exe", "Release/SDL2.dll", "Release/llama.dll", "x/libparakeet.so.1", "Release/main.exe", "x/whisper-stream"]) {
      expect(keep(f), f).toBe(false);
    }
  });

  it("knows this machine's target", () => {
    expect(hostTarget("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(hostTarget("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(() => hostTarget("aix", "ppc")).toThrow();
  });
});
