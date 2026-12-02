// Development only: stands in for the Tauri shell so the UI runs in a normal
// browser. Spawns `node $LOCALCODE_AGENT_JS acp` and pipes its lines over HTTP:
//   GET  /events   server-sent events: line, stderr, exit
//   POST /send     body = one line for the agent's stdin
//   POST /restart  stop the agent and start a new one
//   /term/*        the terminal panel's shells, on pipes (dev-bridge-term.mjs)
// Usage: LOCALCODE_AGENT_JS=../../LocalCode/dist/localcode.js node scripts/dev-bridge.mjs [--port 7345] [--origin URL]...
// --origin replaces the allowed page origins (default: the Vite dev server).

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { handleTerm, stopTerminals } from "./dev-bridge-term.mjs";

const argv = process.argv.slice(2);
const portFlag = argv.indexOf("--port");
const port = portFlag >= 0 ? Number(argv[portFlag + 1]) : 7345;
const origins = argv.flatMap((a, i) => (a === "--origin" && argv[i + 1] ? [argv[i + 1]] : []));
const ALLOWED_ORIGINS = new Set(origins.length ? origins : ["http://localhost:1420", "http://127.0.0.1:1420"]);
const script = process.env.LOCALCODE_AGENT_JS;
if (!script) {
  console.error("Set LOCALCODE_AGENT_JS to the path of localcode.js.");
  process.exit(1);
}
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error("--port needs a number between 1 and 65535.");
  process.exit(1);
}

const MAX_BODY = 64 * 1024 * 1024; // prompts may carry base64 images
const STOP_GRACE_MS = 2000;

/** @type {Set<http.ServerResponse>} */
const clients = new Set();
/** @type {import("node:child_process").ChildProcess | null} */
let agent = null;
let lastError = null;
let lastCode = null;

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${data}\n\n`);
}

function broadcast(event, data) {
  for (const res of clients) sse(res, event, data);
}

function eachLine(stream, cb) {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      cb(buf.slice(0, i).replace(/\r$/, ""));
      buf = buf.slice(i + 1);
    }
  });
  stream.on("end", () => { if (buf) cb(buf.replace(/\r$/, "")); buf = ""; });
}

function start() {
  // Like the app: a missing script is a sentence for the banner, not a Node stack trace.
  if (!fs.existsSync(script)) {
    agent = null;
    lastError = `Could not find the LocalCode agent at ${script}. Check LOCALCODE_AGENT_JS.`;
    lastCode = null;
    broadcast("exit", JSON.stringify({ code: null, error: lastError }));
    return;
  }
  const child = spawn(process.execPath, [script, "acp"], { cwd: os.homedir(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  agent = child;
  lastError = null;
  lastCode = null;
  child.stdin.on("error", () => { /* agent gone; exit handling reports it */ });
  eachLine(child.stdout, (l) => { if (agent === child) broadcast("line", l); });
  // A lone CR would end an SSE field early.
  eachLine(child.stderr, (l) => { if (agent === child) broadcast("stderr", l.replace(/\r/g, "")); });
  const finish = (code) => {
    if (agent !== child) return; // stopped on purpose, or already reported
    agent = null;
    lastCode = code;
    if (code !== 0 && !lastError) lastError = code === null ? "The LocalCode agent was terminated." : `The LocalCode agent exited with code ${code}.`;
    // The reason rides along, like the app's agent://exit.
    broadcast("exit", JSON.stringify({ code, error: lastError }));
  };
  child.on("error", (e) => {
    lastError = `Could not start the LocalCode agent: ${e.message}`;
    finish(null);
  });
  child.on("close", (code) => finish(code));
}

/** Close stdin so the agent can finish cleanly, then kill it after the grace period. */
function stop() {
  const child = agent;
  agent = null;
  if (!child) return;
  child.stdin.end();
  const timer = setTimeout(() => child.kill(), STOP_GRACE_MS);
  child.once("close", () => clearTimeout(timer));
}

// Bound to 127.0.0.1, but any web page could still POST here, so only the dev
// server's origin and local hosts get through (the agent can run commands).
const LOCAL_HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!LOCAL_HOSTS.has(req.headers.host ?? "") || (origin && !ALLOWED_ORIGINS.has(origin))) {
    res.writeHead(403).end("forbidden");
    return;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type" }).end();
    return;
  }

  // The terminal panel's shells (dev-bridge-term.mjs).
  if (await handleTerm(req, res, url, readBody)) return;

  if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    // A page that connects after the agent died still learns why.
    if (!agent) sse(res, "exit", JSON.stringify({ code: lastCode, error: lastError }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/send") {
    let body;
    try { body = (await readBody(req)).replace(/\r?\n$/, ""); } catch (e) {
      res.writeHead(413).end(String(e.message));
      return;
    }
    if (/[\r\n]/.test(body)) { res.writeHead(400).end("a message must be a single line"); return; }
    if (!agent) { res.writeHead(503).end("The LocalCode agent is not running."); return; }
    agent.stdin.write(body + "\n");
    res.writeHead(204).end();
    return;
  }

  if (req.method === "POST" && url.pathname === "/restart") {
    stop();
    start();
    res.writeHead(204).end();
    return;
  }

  res.writeHead(404).end("not found");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`dev bridge on http://127.0.0.1:${port} (agent: ${script}; pages: ${[...ALLOWED_ORIGINS].join(", ")})`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    stop();
    stopTerminals();
    server.close();
    for (const res of clients) res.end();
    // Give the agent its grace period, then leave whatever is left.
    setTimeout(() => process.exit(0), STOP_GRACE_MS + 100).unref();
  });
}

start();
