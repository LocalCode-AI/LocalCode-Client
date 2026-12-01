import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { localCommit } from "../scripts/bundle-agent.mjs";

/** A CLI checkout with one commit, whose .gitignore (like the one released as 0.10.0) misses *.tsbuildinfo. */
function checkout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "localcode-commit-test-"));
  const git = (...args) => execFileSync(
    "git", ["-c", "core.autocrlf=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
    { cwd: dir, stdio: "pipe", encoding: "utf8" },
  ).trim();
  git("init", "-q");
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "index.ts"), "export {};\n");
  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return { dir, git, sha: git("rev-parse", "HEAD"), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

describe("localCommit", () => {
  it("is the bare commit when the only changes are the build's outputs", () => {
    const { dir, sha, done } = checkout();
    try {
      expect(localCommit(dir)).toBe(sha);
      fs.mkdirSync(path.join(dir, "dist"));
      fs.writeFileSync(path.join(dir, "dist", "localcode.js"), "// built\n");
      fs.writeFileSync(path.join(dir, "tsconfig.tsbuildinfo"), "{}\n");
      fs.mkdirSync(path.join(dir, "coverage"));
      fs.writeFileSync(path.join(dir, "coverage", "lcov.info"), "\n");
      expect(localCommit(dir)).toBe(sha);
    } finally {
      done();
    }
  });

  it("is dirty with a changed or a new source file", () => {
    const { dir, git, sha, done } = checkout();
    try {
      fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const changed = 1;\n");
      expect(localCommit(dir)).toBe(`${sha}-dirty`);
      git("checkout", "--", "src/index.ts");
      expect(localCommit(dir)).toBe(sha);
      fs.writeFileSync(path.join(dir, "src", "acp.ts"), "export {};\n");
      expect(localCommit(dir)).toBe(`${sha}-dirty`);
    } finally {
      done();
    }
  });
});
