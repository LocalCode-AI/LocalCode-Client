// Development only: the terminal panel's shells for the UI in a normal browser (dev-bridge.mjs).
// The app runs them in a real pseudo terminal (src-tauri/src/terminal.rs); Node has none, so here
// the shell runs on pipes with a simple line editor in front: typing shows, Backspace works,
// Enter sends the line. Full-screen programs and colours that ask for a terminal will not work.
//   GET  /term/events                     server-sent events: data {id, seq, data}, exit {id, code}
//   POST /term/open   {cwd, label, cols, rows}   -> TermInfo
//   POST /term/write  {id, data}
//   POST /term/resize {id, cols, rows}     (nothing to resize on pipes)
//   POST /term/close  {id}
//   POST /term/list   {}                   -> TermInfo[]
//   POST /term/attach {id}                 -> {seq, text}

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BACKLOG_MAX = 1 << 20;
const MAX_TERMINALS = 10;
const isWindows = process.platform === "win32";

/** @type {Set<import("node:http").ServerResponse>} */
const listeners = new Set();
/** @type {Map<number, any>} */
const terms = new Map();
let next = 0;

const send = (event, data) => { for (const res of listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };

function output(t, text) {
  t.seq += 1;
  t.chunks.push(text);
  t.bytes += text.length;
  while (t.bytes > BACKLOG_MAX && t.chunks.length > 1) t.bytes -= t.chunks.shift().length;
  send("data", { id: t.info.id, seq: t.seq, data: text });
}

const info = (t) => ({ ...t.info });

function open({ cwd, label, cols, rows }) {
  if (terms.size >= MAX_TERMINALS) throw new Error(`You have ${MAX_TERMINALS} terminals open. Close one to open another.`);
  const dir = typeof cwd === "string" && path.isAbsolute(cwd) && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? cwd : os.homedir();
  const shell = isWindows ? process.env.ComSpec || "cmd.exe" : "/bin/sh";
  const args = isWindows ? ["/D", "/K"] : ["-i"];
  const child = spawn(shell, args, { cwd: dir, windowsHide: true, env: { ...process.env, TERM: "dumb" }, detached: !isWindows });
  const id = ++next;
  const t = {
    info: { id, cwd: dir, label: String(label || "Terminal").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 80), shell: path.basename(shell).replace(/\.exe$/i, ""), exited: false, code: null },
    child, seq: 0, chunks: [], bytes: 0, line: "",
  };
  terms.set(id, t);
  void cols; void rows;
  const out = (d) => output(t, d.toString("utf8").replace(/\r?\n/g, "\r\n"));
  child.stdout.on("data", out);
  child.stderr.on("data", out);
  child.stdin.on("error", () => {});
  child.on("close", (code) => {
    t.info.exited = true;
    t.info.code = code;
    send("exit", { id, code });
  });
  child.on("error", (e) => output(t, `\r\n${e.message}\r\n`));
  return info(t);
}

/** The line editor: what is typed shows; Enter hands the line to the shell (cmd echoes it itself). */
function write({ id, data }) {
  const t = terms.get(id);
  if (!t) throw new Error("This terminal is closed.");
  for (const ch of String(data)) {
    if (ch === "\r" || ch === "\n") {
      const line = t.line;
      t.line = "";
      if (isWindows) output(t, "\b \b".repeat(line.length));
      else output(t, "\r\n");
      t.child.stdin.write(line + (isWindows ? "\r\n" : "\n"));
    } else if (ch === "\x7f" || ch === "\b") {
      if (t.line) { t.line = t.line.slice(0, -1); output(t, "\b \b"); }
    } else if (ch === "\x03") {
      t.line = "";
      output(t, "^C\r\n");
    } else if (ch >= " " && ch !== "\x1b") {
      t.line += ch;
      output(t, ch);
    }
  }
}

/** Ends the shell and what it started: the whole tree on Windows, the process group elsewhere. */
function end(t) {
  const pid = t.child.pid;
  if (!pid || t.info.exited) return;
  if (isWindows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else { try { process.kill(-pid, "SIGHUP"); } catch { t.child.kill("SIGHUP"); } }
}

function close({ id }) {
  const t = terms.get(id);
  if (!t) throw new Error("This terminal is closed.");
  terms.delete(id);
  end(t);
}

export function stopTerminals() {
  for (const t of terms.values()) end(t);
  terms.clear();
}

/** Handles /term/*; false when the request is not one of these. */
export async function handleTerm(req, res, url, readBody) {
  if (!url.pathname.startsWith("/term/")) return false;
  if (req.method === "GET" && url.pathname === "/term/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(": connected\n\n");
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
    return true;
  }
  if (req.method !== "POST") { res.writeHead(404).end("not found"); return true; }
  let body;
  try { body = JSON.parse((await readBody(req)) || "{}"); } catch (e) { res.writeHead(400).end(String(e.message)); return true; }
  const reply = (v) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(v ?? null));
  try {
    switch (url.pathname) {
      case "/term/open": return reply(open(body)), true;
      case "/term/write": return reply(write(body)), true;
      case "/term/resize": return reply(null), true;
      case "/term/close": return reply(close(body)), true;
      case "/term/list": return reply([...terms.values()].map(info)), true;
      case "/term/attach": {
        const t = terms.get(body.id);
        if (!t) throw new Error("This terminal is closed.");
        return reply({ seq: t.seq, text: t.chunks.join("") }), true;
      }
      default: res.writeHead(404).end("not found"); return true;
    }
  } catch (e) {
    res.writeHead(400).end(e instanceof Error ? e.message : String(e));
    return true;
  }
}
