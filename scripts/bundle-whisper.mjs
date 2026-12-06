// Puts whisper.cpp's whisper-server and a Whisper model into src-tauri/resources/whisper, so the
// installed app can turn speech into text on this computer without a server of your own
// (src-tauri/src/voice.rs starts it on 127.0.0.1 on the first dictation).
//
//   node scripts/bundle-whisper.mjs [--target <rust-triple>]
//
// Windows and Linux take the prebuilt binaries of the pinned whisper.cpp build; macOS builds the
// same version from source (cmake, Metal, both architectures). Every download is checked against
// the SHA-256 pinned below and cached under ~/.cache/localcode-desktop/whisper.
//
// whisper.cpp: MIT, The ggml authors (its LICENSE goes along). The model: OpenAI's Whisper base
// (MIT), in whisper.cpp's ggml format, 5-bit quantized.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "src-tauri", "resources", "whisper");
const CACHE = path.join(os.homedir(), ".cache", "localcode-desktop", "whisper");

const VERSION = "1.9.6";
const BUILD = "b5907";
const RELEASE = `https://github.com/ggml-org/whisper.cpp/releases/download/${BUILD}`;

export const PINS = {
  "whisper-bin-x64.zip": "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
  "whisper-bin-win-cpu-arm64.zip": "4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd",
  "whisper-bin-ubuntu-x64.tar.gz": "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd",
  "whisper-bin-ubuntu-arm64.tar.gz": "da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef",
  [`whisper.cpp-${VERSION}.tar.gz`]: "7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445",
  "LICENSE": "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d",
  "ggml-base-q5_1.bin": "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
};

export const MODEL = "ggml-base-q5_1.bin";
const URLS = {
  [`whisper.cpp-${VERSION}.tar.gz`]: `https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v${VERSION}.tar.gz`,
  LICENSE: `https://raw.githubusercontent.com/ggml-org/whisper.cpp/v${VERSION}/LICENSE`,
  [MODEL]: `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL}`,
};
const urlOf = (name) => URLS[name] ?? `${RELEASE}/${name}`;

/** What a target takes: a prebuilt archive, or a build from source (macOS). */
export function whisperPlan(target) {
  switch (target) {
    case "x86_64-pc-windows-msvc": return { kind: "zip", archive: "whisper-bin-x64.zip", exe: "whisper-server.exe" };
    case "aarch64-pc-windows-msvc": return { kind: "zip", archive: "whisper-bin-win-cpu-arm64.zip", exe: "whisper-server.exe" };
    case "x86_64-unknown-linux-gnu": return { kind: "tar", archive: "whisper-bin-ubuntu-x64.tar.gz", exe: "whisper-server" };
    case "aarch64-unknown-linux-gnu": return { kind: "tar", archive: "whisper-bin-ubuntu-arm64.tar.gz", exe: "whisper-server" };
    case "aarch64-apple-darwin": return { kind: "source", arch: "arm64", exe: "whisper-server" };
    case "x86_64-apple-darwin": return { kind: "source", arch: "x86_64", exe: "whisper-server" };
    case "universal-apple-darwin": return { kind: "source", arch: "arm64;x86_64", exe: "whisper-server" };
    default: throw new Error(`No whisper.cpp build for target ${target}.`);
  }
}

/** The files of a prebuilt archive the server needs: itself, whisper and ggml (all CPU variants). */
export function keep(name) {
  const base = name.split("/").pop() ?? "";
  // Not the other models' libraries the archives carry (parakeet, llama): only whisper and ggml.
  return /^whisper-server(\.exe)?$/.test(base) || /^(lib)?(whisper|ggml)[\w.-]*\.(dll|so(\.\d+)*)$/.test(base);
}

export function hostTarget(platform = process.platform, arch = process.arch) {
  const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
  const rest = { win32: "pc-windows-msvc", darwin: "apple-darwin", linux: "unknown-linux-gnu" }[platform];
  if (!cpu || !rest) throw new Error(`Cannot tell the target for ${platform}-${arch}. Pass --target.`);
  return `${cpu}-${rest}`;
}

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** A pinned file from the cache, downloaded and checked first if it is not there. */
async function fetchPinned(name) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, name);
  if (fs.existsSync(file) && sha256(file) === PINS[name]) return file;
  console.log(`bundle-whisper: downloading ${name}`);
  const res = await fetch(urlOf(name));
  if (!res.ok) throw new Error(`Could not download ${name}: ${res.status} ${res.statusText}`);
  const tmp = `${file}.part`;
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  const got = sha256(tmp);
  if (got !== PINS[name]) { fs.rmSync(tmp, { force: true }); throw new Error(`${name} does not match its pin (got ${got}).`); }
  fs.renameSync(tmp, file);
  return file;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status ?? r.error?.message}).`);
}

/** Unpacks an archive (zip or tar.gz; bsdtar reads both, on Windows too) into a fresh folder. */
function unpack(archive, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // Windows' own bsdtar reads zip files; a GNU tar earlier on PATH (Git's) would take C: for a host.
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\Windows", "System32", "tar.exe") : "tar";
  run(tar, ["-xf", archive, "-C", dir]);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

async function prebuilt(plan, out) {
  const archive = await fetchPinned(plan.archive);
  const dir = path.join(CACHE, `unpacked-${plan.archive}`);
  unpack(archive, dir);
  let found = false;
  for (const f of walk(dir)) {
    if (!keep(path.relative(dir, f).replaceAll("\\", "/"))) continue;
    // Links resolved: each library under the name the loader asks for, as a plain file.
    const real = fs.realpathSync(f);
    fs.copyFileSync(real, path.join(out, path.basename(f)));
    if (path.basename(f) === plan.exe) found = true;
  }
  if (!found) throw new Error(`${plan.archive} has no ${plan.exe}.`);
  // Linux: ggml needs the OpenMP runtime. The .deb asks for libgomp1; the AppImage brings the
  // runner's copy (GCC Runtime Library Exception), found through LD_LIBRARY_PATH (voice.rs).
  if (plan.kind === "tar" && process.platform === "linux") {
    const arch = plan.archive.includes("arm64") ? "aarch64-linux-gnu" : "x86_64-linux-gnu";
    const gomp = [`/usr/lib/${arch}/libgomp.so.1`, `/lib/${arch}/libgomp.so.1`].find((p) => fs.existsSync(p));
    if (gomp) fs.copyFileSync(fs.realpathSync(gomp), path.join(out, "libgomp.so.1"));
    else console.warn("bundle-whisper: no libgomp.so.1 on this machine; the AppImage relies on the system's.");
  }
}

async function fromSource(plan, out) {
  const tarball = await fetchPinned(`whisper.cpp-${VERSION}.tar.gz`);
  const dir = path.join(CACHE, `src-${VERSION}`);
  unpack(tarball, dir);
  const src = path.join(dir, `whisper.cpp-${VERSION}`);
  const build = path.join(src, "build");
  run("cmake", [
    "-S", src, "-B", build, "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DGGML_NATIVE=OFF",
    "-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_BUILD_EXAMPLES=ON", "-DWHISPER_SDL2=OFF",
    "-DGGML_METAL=ON", "-DGGML_METAL_EMBED_LIBRARY=ON", `-DCMAKE_OSX_ARCHITECTURES=${plan.arch}`, "-DCMAKE_OSX_DEPLOYMENT_TARGET=11.0",
  ]);
  run("cmake", ["--build", build, "--config", "Release", "--target", "whisper-server", "-j", String(os.cpus().length)]);
  const exe = walk(build).find((f) => path.basename(f) === plan.exe);
  if (!exe) throw new Error("The build made no whisper-server.");
  fs.copyFileSync(exe, path.join(out, plan.exe));
}

async function main() {
  const argv = process.argv.slice(2);
  const t = argv.indexOf("--target");
  const target = t >= 0 ? argv[t + 1] : hostTarget();
  const plan = whisperPlan(target);
  const tmp = `${OUT}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  if (plan.kind === "source") await fromSource(plan, tmp); else await prebuilt(plan, tmp);
  if (process.platform !== "win32") fs.chmodSync(path.join(tmp, plan.exe), 0o755);
  fs.copyFileSync(await fetchPinned(MODEL), path.join(tmp, MODEL));
  fs.copyFileSync(await fetchPinned("LICENSE"), path.join(tmp, "LICENSE-whisper.cpp.txt"));
  fs.writeFileSync(path.join(tmp, "whisper.json"), JSON.stringify({ version: VERSION, build: BUILD, target, exe: plan.exe, model: MODEL }, null, 2) + "\n");
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.renameSync(tmp, OUT);
  console.log(`bundle-whisper: whisper.cpp ${VERSION} for ${target} and ${MODEL} in ${path.relative(ROOT, OUT)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`bundle-whisper: ${e.message}`); process.exit(1); });
}
