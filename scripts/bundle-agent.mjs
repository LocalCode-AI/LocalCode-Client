// Puts the LocalCode agent and its own Node into src-tauri/resources/agent, so the installed app
// runs on a machine without Node and never picks up an older global `localcode-agent`.
//
//   node scripts/bundle-agent.mjs [--target <rust-triple>] [--src <path>]
//
// --target defaults to this machine; universal-apple-darwin joins both macOS binaries with lipo.
// --src (or LOCALCODE_SRC) builds that CLI checkout instead of cloning the ref pinned in
// scripts/agent-version.json. Downloads and the clone are cached under ~/.cache/localcode-desktop/.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "src-tauri", "resources", "agent");
const CACHE = path.join(os.homedir(), ".cache", "localcode-desktop");
const NODE_DIST = "https://nodejs.org/dist";

/** Rust target triple to the platform part of Node's archive names. */
const PLATFORMS = {
  "x86_64-pc-windows-msvc": "win-x64",
  "aarch64-pc-windows-msvc": "win-arm64",
  "x86_64-apple-darwin": "darwin-x64",
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-unknown-linux-gnu": "linux-x64",
  "aarch64-unknown-linux-gnu": "linux-arm64",
};
const UNIVERSAL_MAC = "universal-apple-darwin";

function archive(version, platform) {
  const dir = `node-v${version}-${platform}`;
  const win = platform.startsWith("win-");
  return { platform, name: `${dir}.${win ? "zip" : "tar.gz"}`, dir, member: win ? `${dir}/node.exe` : `${dir}/bin/node` };
}

/** Which Node archives a target needs. Node ships no universal macOS binary, so that one is lipo'd from both. */
export function nodePlan(target, version) {
  if (target === UNIVERSAL_MAC) {
    return { binary: "node", combine: "lipo", archives: [archive(version, "darwin-arm64"), archive(version, "darwin-x64")] };
  }
  const platform = PLATFORMS[target];
  if (!platform) throw new Error(`No Node build for target ${target}. Known targets: ${[...Object.keys(PLATFORMS), UNIVERSAL_MAC].join(", ")}.`);
  return { binary: platform.startsWith("win-") ? "node.exe" : "node", combine: null, archives: [archive(version, platform)] };
}

export function hostTarget(platform = process.platform, arch = process.arch) {
  const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
  const rest = { win32: "pc-windows-msvc", darwin: "apple-darwin", linux: "unknown-linux-gnu" }[platform];
  if (!cpu || !rest) throw new Error(`Cannot tell the target for ${platform}-${arch}. Pass --target.`);
  return `${cpu}-${rest}`;
}

/** SHASUMS256.txt as file name to lower-case hex digest. */
export function parseShasums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (m) sums.set(m[2], m[1].toLowerCase());
  }
  return sums;
}

/**
 * The digest an archive must have: the one pinned in agent-version.json, which the release's
 * SHASUMS256.txt has to agree with. The pin is what a poisoned cache or mirror cannot change.
 */
export function pinnedSha(pins, a, sums) {
  const pinned = pins?.[a.platform]?.toLowerCase();
  if (!pinned) throw new Error(`No SHA256 pinned for Node's ${a.platform} build. Add "${a.platform}" to nodeSha256 in scripts/agent-version.json.`);
  const listed = sums.get(a.name);
  if (!listed) throw new Error(`SHASUMS256.txt has no entry for ${a.name}.`);
  if (listed !== pinned) throw new Error(`SHASUMS256.txt says ${listed} for ${a.name}, which does not match the pinned ${pinned}.`);
  return pinned;
}

/**
 * Puts the bundled agent's version and commit into VITE_AGENT_VERSION and VITE_AGENT_COMMIT for
 * vite.config.ts, so the app can tell the agent it runs from the one it was built for. Values
 * already set win; tests set their own.
 */
export function loadAgentVersionEnv() {
  if (process.env.VITEST) return;
  for (const [key, file] of [["VITE_AGENT_VERSION", "VERSION"], ["VITE_AGENT_COMMIT", "COMMIT"]]) {
    if (process.env[key]) continue;
    try {
      process.env[key] = fs.readFileSync(path.join(OUT, file), "utf8").trim();
    } catch { /* no bundle: no version check */ }
  }
}

function log(msg) {
  console.log(`bundle-agent: ${msg}`);
}

function run(cmd, args, opts = {}) {
  // npm is a .cmd shim on Windows, which only a shell runs. One command string, since Node
  // warns about an argument list together with `shell`; the arguments here have no spaces.
  const shim = process.platform === "win32" && cmd === "npm";
  const r = shim
    ? spawnSync([cmd, ...args].join(" "), { stdio: "inherit", shell: true, ...opts })
    : spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status}${opts.cwd ? ` in ${opts.cwd}` : ""}.`);
  return r;
}

function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function download(url, dest) {
  log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${url} answered ${res.status}.`);
  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(tmp, dest);
}

/** The checksum list for a Node version, as a cross-check of the pins; a cached copy is kept. */
async function shasums(version) {
  const file = path.join(CACHE, "node", `v${version}`, "SHASUMS256.txt");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await download(`${NODE_DIST}/v${version}/SHASUMS256.txt`, file);
  }
  return parseShasums(fs.readFileSync(file, "utf8"));
}

/** A Node archive in the cache that matches its pinned digest; a cached file is checked on every run. */
async function nodeArchive(version, a, expected) {
  const file = path.join(CACHE, "node", `v${version}`, a.name);
  if (fs.existsSync(file) && sha256(file) !== expected) {
    log(`cached ${a.name} does not match its checksum, downloading it again`);
    fs.rmSync(file);
  }
  if (!fs.existsSync(file)) {
    await download(`${NODE_DIST}/v${version}/${a.name}`, file);
    const actual = sha256(file);
    if (actual !== expected) {
      fs.rmSync(file);
      throw new Error(`Checksum mismatch for ${a.name}: expected ${expected}, got ${actual}.`);
    }
  }
  return file;
}

/** Windows' own tar (bsdtar) reads zip files; Git Bash's GNU tar does not, and takes C: for a host. */
function tarCommand() {
  return process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

/** Only node and its LICENSE come out of the archive: no npm, no headers. */
function extractNode(file, a) {
  const dir = path.join(CACHE, "extract", a.dir);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  run(tarCommand(), ["-xf", file, "-C", dir, a.member, `${a.dir}/LICENSE`]);
  return { node: path.join(dir, a.member), license: path.join(dir, a.dir, "LICENSE") };
}

async function bundleNode(target, version, pins, outDir) {
  const plan = nodePlan(target, version);
  const sums = await shasums(version);
  const parts = [];
  for (const a of plan.archives) parts.push(extractNode(await nodeArchive(version, a, pinnedSha(pins, a, sums)), a));
  const dest = path.join(outDir, plan.binary);
  if (plan.combine === "lipo") {
    if (process.platform !== "darwin") throw new Error("A universal macOS build needs lipo, so it has to run on macOS.");
    run("lipo", ["-create", "-output", dest, ...parts.map((p) => p.node)]);
  } else {
    fs.copyFileSync(parts[0].node, dest);
  }
  // Tauri keeps file modes when it bundles resources; macOS signing later needs `codesign --force` on this file.
  fs.chmodSync(dest, 0o755);
  fs.copyFileSync(parts[0].license, path.join(outDir, "LICENSE.node"));
  return dest;
}

let noHooks = null;

/** Git with hooks off (a cached or checked-out .git/hooks is not ours to trust) and no file:// transport. */
function git(args, opts = {}) {
  if (!noHooks) {
    noHooks = fs.mkdtempSync(path.join(os.tmpdir(), "localcode-bundle-nohooks-"));
    process.on("exit", () => fs.rmSync(noHooks, { recursive: true, force: true }));
  }
  return run("git", ["-c", `core.hooksPath=${noHooks}`, "-c", "protocol.file.allow=never", ...args], opts);
}

function gitOut(args, cwd) {
  return git(["-C", cwd, ...args], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).stdout.trim();
}

/**
 * What a build leaves in a CLI checkout. Released .gitignore files may miss some of them
 * (0.10.0 has no *.tsbuildinfo), and a build is no change to the source.
 */
const BUILD_OUTPUTS = [":(exclude)dist", ":(exclude)node_modules", ":(exclude)coverage", ":(exclude,glob)**/*.tsbuildinfo"];

/** The commit a checkout is at, with `-dirty` when its source has changes; `unknown` outside git. */
export function localCommit(dir) {
  try {
    const sha = gitOut(["rev-parse", "HEAD"], dir);
    // --no-optional-locks: reading the status of someone's checkout must not rewrite its index.
    const dirty = gitOut(["--no-optional-locks", "status", "--porcelain", "--", ".", ...BUILD_OUTPUTS], dir) !== "";
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return "unknown";
  }
}

/** The CLI checkout to build: --src, LOCALCODE_SRC, or the pinned ref, resolved to a commit and cloned into the cache. */
function cliSource(srcFlag, pin) {
  const local = srcFlag ?? process.env.LOCALCODE_SRC;
  if (local) {
    const dir = path.resolve(local);
    if (!fs.existsSync(path.join(dir, "package.json"))) throw new Error(`${dir} is not a LocalCode checkout (no package.json).`);
    return { dir, fresh: false, commit: localCommit(dir) };
  }
  const dir = path.join(CACHE, "cli");
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.rmSync(dir, { recursive: true, force: true });
    git(["clone", "--no-checkout", `https://github.com/${pin.repo}.git`, dir]);
  }
  log(`fetching ${pin.repo} at ${pin.ref}`);
  git(["-C", dir, "fetch", "--depth", "1", "origin", pin.ref]);
  // A branch moves, so the bundle records (and builds) the one commit it resolved to.
  const commit = gitOut(["rev-parse", "FETCH_HEAD^{commit}"], dir);
  git(["-C", dir, "checkout", "--force", "--detach", commit]);
  git(["-C", dir, "clean", "-fdx", "--quiet"]);
  return { dir, fresh: true, commit };
}

function buildCli({ dir, fresh }) {
  // A local checkout keeps its node_modules; only a fresh one (a clone, or CI's checkout) installs.
  // Scripts stay off: the build needs none, and node-pty (a test dependency) would compile.
  if (fresh || !fs.existsSync(path.join(dir, "node_modules"))) {
    run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dir });
  }
  run("npm", ["run", "build"], { cwd: dir });
  if (!fs.existsSync(path.join(dir, "dist", "localcode.js"))) throw new Error(`The build left no dist/localcode.js in ${dir}.`);
}

/**
 * Production dependencies in a staging folder of their own, installed again whenever the CLI's
 * package.json or lockfile changes. Optional ones are left out: discord-rpc's register-scheme is a
 * native addon from GitHub, and it copes without.
 */
function productionModules(dir) {
  const files = ["package.json", "package-lock.json"];
  const hash = createHash("sha256");
  for (const f of files) hash.update(fs.readFileSync(path.join(dir, f)));
  const key = hash.digest("hex");
  const stage = path.join(CACHE, "deps");
  const done = path.join(stage, ".done");
  if (!fs.existsSync(done) || fs.readFileSync(done, "utf8").trim() !== key) {
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(stage, f));
    run("npm", ["ci", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: stage });
    fs.writeFileSync(done, `${key}\n`);
  }
  return path.join(stage, "node_modules");
}

/**
 * Runs the bundled agent in acp mode once when this machine can: `initialize` and
 * `_localcode/info` over stdio must come back as JSON-RPC results with the bundled version, so a
 * broken bundle (a missing chunk or dependency) fails the build and not the app.
 */
function smokeTest(node, outDir, version, target) {
  if (target !== hostTarget() && !(target === UNIVERSAL_MAC && process.platform === "darwin")) return;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "localcode-bundle-"));
  try {
    const input = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1, clientCapabilities: {} } },
      { jsonrpc: "2.0", id: 2, method: "_localcode/info", params: {} },
    ].map((m) => `${JSON.stringify(m)}\n`).join("");
    // stdin closes after the two requests; the agent answers them and exits.
    const r = spawnSync(node, [path.join(outDir, "localcode.js"), "acp"], {
      input,
      encoding: "utf8",
      timeout: 60_000,
      cwd: home,
      // An older CLI knows no LOCALCODE_HOME and writes to the user's home; keep that in the temp folder too.
      env: { ...process.env, LOCALCODE_HOME: home, HOME: home, USERPROFILE: home },
    });
    if (r.error) throw r.error;
    const results = new Map();
    for (const line of r.stdout.split("\n")) {
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && "result" in msg) results.set(msg.id, msg.result);
      } catch { /* not a protocol line */ }
    }
    if (!results.has(1) || results.get(2)?.version !== version) {
      throw new Error(`The bundled agent did not answer initialize and _localcode/info (${version}) in acp mode: exit ${r.status}, ${JSON.stringify((r.stdout + r.stderr).slice(0, 2000))}.`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== "--target" && flag !== "--src") throw new Error(`Unknown option ${flag}. Usage: bundle-agent.mjs [--target <rust-triple>] [--src <path>]`);
    const value = argv[++i];
    if (!value) throw new Error(`${flag} needs a value.`);
    out[flag.slice(2)] = value;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pin = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "agent-version.json"), "utf8"));
  const target = args.target ?? hostTarget();
  log(`target ${target}, Node ${pin.node}`);

  const source = cliSource(args.src, pin.cli);
  buildCli(source);
  const pkg = JSON.parse(fs.readFileSync(path.join(source.dir, "package.json"), "utf8"));
  const modules = productionModules(source.dir);

  // Built next to the old bundle and swapped in at the end, so a failed run leaves the old one as it was.
  const tmp = `${OUT}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const node = await bundleNode(target, pin.node, pin.nodeSha256, tmp);
    fs.cpSync(path.join(source.dir, "dist"), tmp, { recursive: true });
    fs.cpSync(modules, path.join(tmp, "node_modules"), { recursive: true });
    // The agent reads its version from the nearest package.json, and "type" makes the chunks ES modules.
    const manifest = { name: pkg.name, version: pkg.version, type: pkg.type, license: pkg.license, dependencies: pkg.dependencies };
    fs.writeFileSync(path.join(tmp, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    if (fs.existsSync(path.join(source.dir, "LICENSE"))) fs.copyFileSync(path.join(source.dir, "LICENSE"), path.join(tmp, "LICENSE"));
    fs.writeFileSync(path.join(tmp, "VERSION"), `${pkg.version}\n`);
    fs.writeFileSync(path.join(tmp, "COMMIT"), `${source.commit}\n`);
    smokeTest(node, tmp, pkg.version, target);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.renameSync(tmp, OUT);
  log(`agent ${pkg.version} (commit ${source.commit}) with Node ${pin.node} for ${target} is in ${path.relative(ROOT, OUT)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`bundle-agent: ${e.message}`);
    process.exit(1);
  });
}
