// Development only: a tiny scripted ACP agent so the UI can be looked at
// without a model server. Speaks newline-delimited JSON-RPC on stdio like
// `localcode acp`; argv is ignored, state lives in memory.
// Usage: LOCALCODE_AGENT_JS=/absolute/path/to/scripts/mock-agent.mjs node scripts/dev-bridge.mjs
// (absolute, because the bridge starts the agent in the home folder)
// A prompt of "hi" (or anything short) gets a one-line reply, one that mentions
// "long run" takes eight steps and streams a long answer, "long history" adds 2000
// earlier messages that load when the chat is opened again, "tokens" stops early
// with max_tokens, "offline" fails as if the model server
// were down, "missing model" as if the model were not installed; anything else
// streams thinking, a read, an edit that asks for permission, and an answer.
// `_localcode/update/check` always reports a newer version.
// Skills (`_localcode/skills/*`) live in memory with the core's shapes and refusals;
// enabled ones join the slash commands of every chat.
// A quick chat (session/new with `_meta.localcode.kind: "chat"`) has no folder, only the build
// mode, only /compact plus user skills as commands, and never runs a tool: like the core, it
// answers in words, refuses the project commands, and "offline" still fails like a code chat.
// The agent hub (`_localcode/agents/*`) has two other agents: "backend", a LocalCode session in
// api-server that is working, and "claude", a foreign agent with an answer. A message to either
// makes it work for a moment and then answer; a second one before that is refused as busy.
// A prompt that mentions "ask backend" gets a message delivered from backend into the chat a moment
// later, which the chat then answers in a turn framed by `_localcode/turn` (Stop cancels it).
// The "hub" setting turns all of it off.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const sessions = new Map(); // id -> { kind, cwd, title, mode, updatedAt, log: update[], cancelled, busy }
const waiting = new Map(); // our request id -> resolve
let nextOwnId = 1;
let nextSession = 1;
let model = "qwen3-coder:30b";
// The settings the real agent has (src/shared/settings.ts), kept in memory.
const config = {
  provider: "ollama", url: "http://localhost:11434", temperature: 0.1, maxTokens: 8192, toolMode: "auto",
  lspAutoInstall: true, dangerous: "ask", animations: true, mouse: true, updateCheck: true, discord: false, hub: true,
  trusted: ["C:/Users/dev/projects/api-server"],
};

const COMMANDS = [
  { name: "undo", description: "Undo the last change" },
  { name: "compact", description: "Summarize the chat to free up context" },
  { name: "review", description: "Review uncommitted changes" },
  { name: "init", description: "Write LOCALCODE.md for this project" },
];

// Like the core's skills: user ones from the home folder (`.agents` ones are read-only), project ones per trusted folder.
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HOME = "C:/Users/dev";
const skillStore = [
  { name: "commit-message", description: "Writes a commit message from the staged changes, one line per user-visible change.", body: "1. Run git diff --staged.\n2. Write one line per change a user would notice.\n3. Keep the first line under 72 characters.", scope: "user", root: ".localcode" },
  { name: "pdf-forms", description: "Fills in PDF forms from a JSON file.", body: "Use the pdf tools to read the form fields first.", scope: "user", root: ".agents", warnings: ["The description repeats the name."] },
  // In .localcode, but its folder has another name: read-only, like the core.
  { name: "deploy-notes", dir: "deploy", description: "Writes the deploy checklist for a release.", body: "List the migrations, flags and rollback steps.", scope: "user", root: ".localcode" },
  { name: "release-notes", description: "Drafts release notes from the commits since the last tag.", body: "Group the commits by feature, fix and chore.", scope: "project", root: ".localcode", cwd: "C:/Users/dev/projects/api-server" },
];
const disabledSkills = new Set();
const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const isTrusted = (cwd) => !!cwd && config.trusted.some((t) => norm(cwd) === norm(t) || norm(cwd).startsWith(`${norm(t)}/`));

/** What a folder sees, project skills first so they win on equal names. */
function visibleSkills(cwd) {
  const out = new Map();
  const project = isTrusted(cwd) ? skillStore.filter((k) => k.scope === "project" && norm(k.cwd) === norm(cwd)) : [];
  for (const k of [...project, ...skillStore.filter((x) => x.scope === "user")]) if (!out.has(k.name)) out.set(k.name, k);
  return [...out.values()];
}
const skillDir = (k) => `${k.scope === "user" ? HOME : norm(k.cwd)}/${k.root}/skills/${k.dir ?? k.name}`;
// Files the core would skip, with its reasons.
const SKIPPED = [
  { path: `${HOME}/.localcode/skills/broken/SKILL.md`, reason: "frontmatter has no closing ---" },
  { path: `${HOME}/.agents/skills/notes/SKILL.md`, reason: "missing description" },
];
const skillRow = (k) => ({
  name: k.name, description: k.description, scope: k.scope, path: `${skillDir(k)}/SKILL.md`,
  enabled: !disabledSkills.has(k.name), editable: k.root === ".localcode" && !k.dir, warnings: k.warnings ?? [],
});
const badParams = (message) => ({ code: -32602, message });

function saveSkill(p) {
  const name = String(p.name ?? "");
  if (name.length > 64 || !SKILL_NAME.test(name)) throw badParams("The name needs 1 to 64 characters: lowercase letters, digits and single hyphens.");
  const description = String(p.description ?? "").replace(/\s+/g, " ").trim();
  if (!description) throw badParams("Add a description so the agent knows when to use the skill.");
  if (description.length > 1024) throw badParams("The description can have at most 1024 characters.");
  if (p.scope !== "user" && p.scope !== "project") throw badParams("The scope is user or project.");
  if (p.scope === "project" && !isTrusted(p.cwd)) throw badParams("Trust this folder first to keep skills in it.");
  const cwd = p.scope === "project" ? norm(p.cwd) : undefined;
  const same = skillStore.find((k) => k.name === name && k.scope === p.scope && k.root === ".localcode" && !k.dir && (k.scope === "user" || norm(k.cwd) === cwd));
  const winner = visibleSkills(p.cwd).find((k) => k.name === name);
  // Like the core's root order: user .agents < user .localcode < project .agents < project .localcode.
  const rank = (k) => (k.scope === "project" ? 2 : 0) + (k.root === ".localcode" ? 1 : 0);
  if (winner && winner !== same && rank(winner) >= (p.scope === "project" ? 3 : 1)) {
    throw badParams(`Another skill named ${name} in ${skillDir(winner)} takes precedence.`);
  }
  if (same && !p.overwrite) throw badParams(`A skill named ${name} already exists.`);
  const body = String(p.body ?? "").replace(/\r\n?/g, "\n").trim();
  if (same) Object.assign(same, { description, body });
  else skillStore.push({ name, description, body, scope: p.scope, root: ".localcode", ...(cwd ? { cwd } : {}) });
  return { path: `${skillDir(same ?? skillStore.at(-1))}/SKILL.md` };
}

function deleteSkill(p) {
  if (p.scope === "project" && !isTrusted(p.cwd)) throw badParams("Trust this folder first to keep skills in it.");
  const i = skillStore.findIndex((k) => k.name === p.name && k.scope === p.scope && (k.scope === "user" || norm(k.cwd) === norm(p.cwd)));
  if (i < 0) throw badParams(`No skill named ${p.name} in that scope.`);
  if (skillStore[i].root !== ".localcode" || skillStore[i].dir) throw badParams("Only skills in a .localcode/skills folder can be deleted here.");
  skillStore.splice(i, 1);
  return {};
}

/**
 * The built-in commands plus the folder's enabled skills, like the core's available_commands_update.
 * A quick chat gets /compact and the user's skills only.
 */
const commandsFor = (s) => {
  const builtIn = s.kind === "chat" ? COMMANDS.filter((c) => c.name === "compact") : COMMANDS;
  return [
    ...builtIn,
    ...visibleSkills(s.kind === "chat" ? null : s.cwd).filter((k) => !disabledSkills.has(k.name) && !COMMANDS.some((c) => c.name === k.name))
      .map((k) => ({ name: k.name, description: k.description.slice(0, 100), input: { hint: "what to do with it" } })),
  ];
};
const sendCommands = (id) => update(id, { sessionUpdate: "available_commands_update", availableCommands: commandsFor(sessions.get(id)) });
const refreshCommands = () => { for (const id of sessions.keys()) sendCommands(id); };

/** The core's chat title: cut at a word that ends late enough, else a hard cut. */
function titleFrom(text) {
  const t = text.replace(/@\S+/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= 60) return t;
  const space = t.lastIndexOf(" ", 60);
  return `${t.slice(0, space > 30 ? space : 60).trimEnd()}…`;
}

const MODES = [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }, { id: "debug", name: "Debug" }];

const write = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function update(sessionId, u) {
  const s = sessions.get(sessionId);
  if (s && u.sessionUpdate !== "available_commands_update") s.log.push(u);
  write({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } });
}

function ask(method, params) {
  const id = nextOwnId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    write({ jsonrpc: "2.0", id, method, params });
  });
}

async function stream(sessionId, kind, text, chunk = 6, delay = 18) {
  const s = sessions.get(sessionId);
  for (let i = 0; i < text.length; i += chunk) {
    if (s.cancelled) return false;
    update(sessionId, { sessionUpdate: kind, content: { type: "text", text: text.slice(i, i + chunk) } });
    await sleep(delay);
  }
  return true;
}

const OLD_CONFIG = `import { readFileSync } from "node:fs";

export interface Config {
  port: number;
  host: string;
}

export function loadConfig(file: string): Config {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return { port: raw.port, host: raw.host };
}
`;
const NEW_CONFIG = `import { readFileSync } from "node:fs";

export interface Config {
  port: number;
  host: string;
}

const DEFAULTS: Config = { port: 8080, host: "127.0.0.1" };

export function loadConfig(file: string): Config {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return { ...DEFAULTS, ...raw };
}
`;

const ANSWER = `The crash came from \`loadConfig\`: a config file without \`port\` gave \`undefined\`, and the server then tried to listen on it.

## What changed

- Added \`DEFAULTS\` with port 8080 and host 127.0.0.1.
- Values from the file now override the defaults instead of replacing them.

\`\`\`ts
const DEFAULTS: Config = { port: 8080, host: "127.0.0.1" };

export function loadConfig(file: string): Config {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return { ...DEFAULTS, ...raw };
}
\`\`\`

Run \`npm test\` to check that the config tests still pass.`;

async function prompt(id, p) {
  const s = sessions.get(p.sessionId);
  if (!s) return write({ jsonrpc: "2.0", id, error: { code: -32002, message: "Unknown session" } });
  const text = (p.prompt ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  s.log.push({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
  if (s.title === "New chat") s.title = titleFrom(text) || "New chat";
  s.cancelled = false;
  const done = (stopReason) => { s.updatedAt = Date.now(); write({ jsonrpc: "2.0", id, result: { stopReason } }); };

  if (/\bask backend\b/i.test(text)) {
    s.busy = true;
    await stream(p.sessionId, "agent_message_chunk", "I asked backend to run the API tests. Its answer will come in here.");
    s.busy = false;
    done("end_turn");
    if (config.hub) void deliverFromBackend(p.sessionId);
    return;
  }
  if (s.kind === "chat") return chatPrompt(p.sessionId, s, text, done);
  if (/\boffline\b/i.test(text) || /\bmissing model\b/i.test(text)) {
    await sleep(300);
    const offline = /\boffline\b/i.test(text);
    update(p.sessionId, offline
      ? { sessionUpdate: "notice", severity: "error", title: `Could not reach the model server at ${config.url}: fetch failed`, code: "provider_unreachable" }
      : { sessionUpdate: "notice", severity: "error", title: `Model "${model}" not found`, code: "model_not_found" });
    return done("end_turn");
  }
  if (/\blong run\b/i.test(text)) {
    // Eight steps and a long streamed answer, for checking motion and frame times.
    const steps = [
      ["read", "Read src/server.ts"], ["read", "Read src/config.ts"], ["search", 'Search "listen" in src'],
      ["read", "Read test/config.test.ts"], ["execute", "Run npm test"], ["search", 'Search "DEFAULTS" in src'],
      ["read", "Read package.json"], ["execute", "Run npm run build"],
    ];
    for (const [i, [kind, title]] of steps.entries()) {
      const toolCallId = `L${i}`;
      update(p.sessionId, { sessionUpdate: "tool_call", toolCallId, title, kind, status: "in_progress" });
      await sleep(260);
      if (s.cancelled) return done("cancelled");
      update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: `${title} done` } }] });
      await sleep(140);
    }
    const long = Array.from({ length: 6 }, (_, i) => `${ANSWER}\n\n### Part ${i + 2}\n\n- one point about the change\n- another point, a bit longer, so the line wraps in a narrow window\n`).join("\n\n");
    if (!(await stream(p.sessionId, "agent_message_chunk", long, 6, 12))) return done("cancelled");
    return done("end_turn");
  }
  if (/\blong history\b/i.test(text)) {
    // 1000 earlier turns (2000 messages, a tool step every fourth turn), kept in the log only:
    // opening the chat again replays them, so a long chat can be profiled.
    await stream(p.sessionId, "agent_message_chunk", "Added 2000 messages of history. Open this chat again to load them.", 40, 0);
    for (let i = 0; i < 1000; i++) {
      s.log.push({ sessionUpdate: "user_message_chunk", content: { type: "text", text: `Question ${i + 1}: why does the config loader fail when the file has no port?` } });
      if (i % 4 === 0) {
        s.log.push({ sessionUpdate: "tool_call", toolCallId: `h${i}`, title: "Read src/config.ts", kind: "read", status: "in_progress" });
        s.log.push({ sessionUpdate: "tool_call_update", toolCallId: `h${i}`, status: "completed", content: [{ type: "content", content: { type: "text", text: OLD_CONFIG } }] });
      }
      s.log.push({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: i % 3 === 0 ? ANSWER : `Answer ${i + 1}. The loader returned \`undefined\` for a missing **port**, so the server tried to listen on nothing.\n\n- Added defaults\n- Kept values from the file` } });
    }
    return done("end_turn");
  }
  if (/\btokens?\b/i.test(text)) {
    // Shows a turn whose answer is followed by a stop notice.
    await sleep(200);
    await stream(p.sessionId, "agent_message_chunk", "Here is the start of a long summary of the project structure, cut off when the model reached its token limit.");
    return done("max_tokens");
  }
  if (text.trim().length < 12) {
    await sleep(300);
    await stream(p.sessionId, "agent_message_chunk", "Hi. I can read, change and run code in this folder. What should we work on?");
    update(p.sessionId, { sessionUpdate: "usage_update", used: 2140, size: 32768 });
    return done("end_turn");
  }

  await sleep(250);
  if (!(await stream(p.sessionId, "agent_thought_chunk", "The server crashes on start. The stack trace points at the config loader, so I should read src/config.ts first and see how missing fields are handled.", 8, 30))) return done("cancelled");
  if (!(await stream(p.sessionId, "agent_message_chunk", "Looking at the config loader first."))) return done("cancelled");
  await sleep(200);

  update(p.sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read src/config.ts", kind: "read", status: "in_progress", locations: [{ path: "src/config.ts" }] });
  await sleep(700);
  update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: OLD_CONFIG } }] });

  update(p.sessionId, { sessionUpdate: "tool_call", toolCallId: "t2", title: 'Search "loadConfig" in src', kind: "search", status: "in_progress" });
  await sleep(500);
  update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t2", status: "completed", content: [{ type: "content", content: { type: "text", text: "src/config.ts:9\nsrc/server.ts:4\nsrc/server.ts:12\ntest/config.test.ts:3" } }] });
  await sleep(200);

  const diff = { type: "diff", path: "src/config.ts", oldText: OLD_CONFIG, newText: NEW_CONFIG };
  update(p.sessionId, {
    sessionUpdate: "tool_call", toolCallId: "t3", title: "Edit src/config.ts", kind: "edit", status: "pending",
    content: [diff], locations: [{ path: "src/config.ts" }],
    _meta: { localcode: { dangerous: false, reason: "Changes one file in this folder." } },
  });
  s.asking = ask("session/request_permission", {
    sessionId: p.sessionId, toolCall: { toolCallId: "t3" },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "always", name: "Always in this folder", kind: "allow_always" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  });
  const answer = await s.asking;
  s.asking = null;
  const outcome = answer?.result?.outcome;
  if (s.cancelled || outcome?.outcome !== "selected") {
    update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", status: "failed", rawOutput: { error: "Cancelled" } });
    return done("cancelled");
  }
  if (outcome.optionId === "deny") {
    update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", status: "failed", rawOutput: { error: "Denied by the user" } });
    await stream(p.sessionId, "agent_message_chunk", "Understood, I left src/config.ts as it was.");
    return done("end_turn");
  }
  update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", status: "in_progress" });
  await sleep(300);
  update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t3", status: "completed", content: [diff], rawOutput: { output: "Edited src/config.ts" } });

  update(p.sessionId, { sessionUpdate: "tool_call", toolCallId: "t4", title: "Run npm test", kind: "execute", status: "in_progress" });
  await sleep(900);
  update(p.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t4", status: "completed", content: [{ type: "content", content: { type: "text", text: "> vitest run\n\n ✓ test/config.test.ts (4 tests)\n\n Test Files  1 passed (1)\n      Tests  4 passed (4)" } }] });

  if (!(await stream(p.sessionId, "agent_message_chunk", ANSWER, 5, 14))) return done("cancelled");
  update(p.sessionId, { sessionUpdate: "usage_update", used: 9480, size: 32768 });
  done("end_turn");
}

const CHAT_ANSWER = `A closure is a function that keeps access to the variables of the scope it was created in, even after that scope has returned.

\`\`\`js
function counter() {
  let n = 0;
  return () => ++n;
}
const next = counter();
next(); // 1
next(); // 2
\`\`\`

Each call to \`counter()\` makes a new \`n\`, so two counters never share a count.`;

/** A quick chat: words only, never a tool. The core refuses the project commands the same way. */
async function chatPrompt(sessionId, s, text, done) {
  const cmd = /^\/(\S+)/.exec(text.trim())?.[1];
  if (cmd && cmd !== "compact" && COMMANDS.some((c) => c.name === cmd)) {
    await stream(sessionId, "agent_message_chunk", "Not available in a chat. Open a project in Code to work with files.", 40, 0);
    return done("end_turn");
  }
  if (/\boffline\b/i.test(text)) {
    await sleep(300);
    update(sessionId, { sessionUpdate: "notice", severity: "error", title: `Could not reach the model server at ${config.url}: fetch failed`, code: "provider_unreachable" });
    return done("end_turn");
  }
  await sleep(250);
  if (text.trim().length < 12) {
    await stream(sessionId, "agent_message_chunk", "Hi. Ask me anything. For work on a project, open it in Code.");
    update(sessionId, { sessionUpdate: "usage_update", used: 820, size: 32768 });
    return done("end_turn");
  }
  if (!(await stream(sessionId, "agent_thought_chunk", "A short explanation with one small example should do.", 8, 30))) return done("cancelled");
  // "long run": a long answer, for switching areas while it streams.
  const answer = /\blong run\b/i.test(text) ? Array.from({ length: 6 }, (_, i) => `${CHAT_ANSWER}\n\n### Part ${i + 2}\n\nMore about scopes.`).join("\n\n") : CHAT_ANSWER;
  if (!(await stream(sessionId, "agent_message_chunk", answer, 5, 14))) return done("cancelled");
  update(sessionId, { sessionUpdate: "usage_update", used: 1960, size: 32768 });
  return done("end_turn");
}

function listFiles(dir, depth = 3, base = dir, out = []) {
  if (depth < 0 || out.length > 400) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(full, depth - 1, base, out);
    else out.push(path.relative(base, full).replace(/\\/g, "/"));
  }
  return out;
}

const onOff = (v) => (v ? "on" : "off");
const toggle = (id, group, label, hint) => ({ id, group, label, hint, kind: "toggle", value: onOff(config[id]), on: config[id] });
const MODEL = "Model and server";

const settingsPayload = () => ({
  groups: [MODEL, "Agent", "Interface", "Integrations"],
  settings: [
    { id: "provider", group: MODEL, label: "server", hint: "Which app runs the model", kind: "choice", value: config.provider === "ollama" ? "Ollama" : "LM Studio", choices: ["lmstudio", "ollama"], raw: config.provider },
    { id: "url", group: MODEL, label: "address", hint: "Where the server listens", kind: "text", value: config.url, raw: config.url },
    { id: "model", group: MODEL, label: "model", hint: "Enter picks one from the server", kind: "action", value: model },
    { id: "temperature", group: MODEL, label: "temperature", hint: "Lower is more precise, higher more creative", kind: "number", step: 0.1, min: 0, max: 1.5, value: config.temperature.toFixed(1), raw: config.temperature },
    { id: "maxTokens", group: MODEL, label: "answer length", hint: "Most tokens one answer may have", kind: "number", step: 1024, min: 1024, max: 65536, value: `${config.maxTokens} tokens`, raw: config.maxTokens },
    { id: "toolMode", group: MODEL, label: "tool calls", hint: "auto uses the server tool API when the model supports it", kind: "choice", choices: ["auto", "native", "text"], value: config.toolMode, raw: config.toolMode },
    toggle("lspAutoInstall", "Agent", "install language servers", "Fetch a missing language server the first time it is needed"),
    { id: "dangerous", group: "Agent", label: "dangerous commands", hint: "rm -rf, force push and the like: ask first, or allow", kind: "choice", choices: ["ask", "allow"], value: config.dangerous, raw: config.dangerous },
    toggle("hub", "Agent", "talk to other agents", "Other LocalCode sessions and agents on this computer can message your chats"),
    { id: "trusted", group: "Agent", label: "trusted folders", hint: "File changes there need no approval. Enter lists them", kind: "action", value: config.trusted.length ? `${config.trusted.length} folder${config.trusted.length === 1 ? "" : "s"}` : "none", list: [...config.trusted] },
    { id: "rules", group: "Agent", label: "project rules", hint: "LOCALCODE.md, sent with every task. Enter creates or shows it", kind: "action", value: "/init" },
    toggle("animations", "Interface", "animations", "Fades, glows and smooth scrolling"),
    toggle("mouse", "Interface", "mouse", "Hover, clicks and drag to copy. Off: the terminal selects text"),
    toggle("updateCheck", "Interface", "update check", "Look for a new version at start"),
    toggle("discord", "Integrations", "discord status", "Show your folder in your Discord profile"),
  ],
});

function setSetting(id, value) {
  const cur = settingsPayload().settings.find((x) => x.id === id);
  if (!cur) throw { code: -32602, message: `Unknown setting: ${id}` };
  if (id === "model") throw { code: -32602, message: "Use _localcode/models/set" };
  if (id === "trusted") {
    // Like the core: the app may only remove folders, never add one.
    if (!Array.isArray(value) || value.some((v) => !config.trusted.includes(v))) {
      throw { code: -32602, message: "trusted takes a list of folders that are already trusted" };
    }
    config.trusted = value.map(String);
  } else if (cur.kind === "toggle") {
    if (typeof value !== "boolean") throw { code: -32602, message: `${id} takes true or false` };
    config[id] = value;
  } else if (cur.kind === "choice") {
    if (!cur.choices.includes(value)) throw { code: -32602, message: `${id} takes one of: ${cur.choices.join(", ")}` };
    config[id] = value;
    if (id === "provider") config.url = value === "ollama" ? "http://localhost:11434" : "http://localhost:1234/v1";
  } else if (cur.kind === "number") {
    const n = Number(value);
    if (!Number.isFinite(n)) throw { code: -32602, message: `${id} takes a number` };
    config[id] = Math.min(cur.max, Math.max(cur.min, n));
  } else if (cur.kind === "text") {
    config[id] = String(value).trim();
  } else {
    throw { code: -32602, message: `${id} cannot be set this way` };
  }
}

// ── The agent hub ──
const hubAgents = [
  { id: "a_backend", name: "backend", kind: "localcode", cwd: "C:/Users/dev/projects/api-server", state: "working", pid: 4120, updatedAt: Date.now(), answer: null, busy: false },
  { id: "a_claude", name: "claude", kind: "foreign", cwd: "C:/Users/dev/projects/web", state: "done", pid: 5532, updatedAt: Date.now(),
    answer: "I went through the login form. Two things:\n\n- the password field has no `autocomplete` attribute\n- the error message is read out twice by screen readers\n\nBoth are fixed in `src/LoginForm.tsx`.", busy: false },
];
const ANSWERS = {
  backend: "The API tests pass again: 42 of 42. The port default is now 8080 in `src/config.ts`.",
  claude: "Done. I reviewed the diff and left two notes in `REVIEW.md`.",
};
const agentsChanged = () => write({ jsonrpc: "2.0", method: "_localcode/agents/changed", params: {} });
const hubOff = () => ({ code: -32004, message: "Talking to other agents is off. Turn it on in Settings." });
const selfAgent = (id) => `a_${id.replace(/\W/g, "")}`;
function agentsList() {
  if (!config.hub) return { agents: [], self: {} };
  const own = [...sessions].map(([id, s]) => ({ id: selfAgent(id), name: s.title === "New chat" ? (s.kind === "chat" ? "Chat" : path.basename(s.cwd)) : s.title, kind: "localcode", cwd: s.cwd, state: s.busy ? "working" : "idle", pid: process.pid, updatedAt: s.updatedAt }));
  const self = Object.fromEntries([...sessions.keys()].map((id) => [id, selfAgent(id)]));
  return { agents: [...own, ...hubAgents.map(({ answer, busy, ...a }) => a)], self };
}
function hubAgent(target) {
  if (!config.hub) throw hubOff();
  if (typeof target !== "string" || !target) throw badParams("target is required");
  const a = hubAgents.find((x) => x.id === target);
  if (!a) throw { code: -32001, message: "That agent is not on the hub any more." };
  return a;
}
function setAgentState(a, state, answer) {
  a.state = state;
  a.updatedAt = Date.now();
  if (answer !== undefined) a.answer = answer;
  agentsChanged();
}
/** A message from backend lands in the chat as a delivered prompt, and the chat answers it. */
async function deliverFromBackend(sessionId) {
  const s = sessions.get(sessionId);
  const backend = hubAgents[0];
  setAgentState(backend, "working");
  await sleep(1200);
  if (!s || s.busy) return;
  s.busy = true;
  s.cancelled = false;
  // Like the core: a turn the app did not ask for is framed by `_localcode/turn`, and session/cancel stops it.
  const turn = (state) => write({ jsonrpc: "2.0", method: "_localcode/turn", params: { sessionId, state } });
  turn("start");
  const text = "The API tests pass again. Can you update the changelog for the new port default?";
  update(sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text }, _meta: { localcode: { from: "backend" } } });
  agentsChanged();
  await sleep(400);
  update(sessionId, { sessionUpdate: "tool_call", toolCallId: "d1", title: "Read CHANGELOG.md", kind: "read", status: "in_progress" });
  for (let i = 0; i < 20 && !s.cancelled; i++) await sleep(100);
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "d1", status: s.cancelled ? "failed" : "completed" });
  const ok = !s.cancelled && await stream(sessionId, "agent_message_chunk", "Added a line to CHANGELOG.md: the server now listens on port 8080 when the config has no port.");
  s.busy = false;
  s.updatedAt = Date.now();
  turn("end");
  setAgentState(backend, "done", ok ? "Thanks. The changelog has the port default now." : null);
}

const modelList = () => ({ provider: config.provider, current: model, models: ["qwen3-coder:30b", "qwen3:8b", "devstral:24b", "gpt-oss:20b"] });

const handlers = {
  initialize: () => ({
    protocolVersion: 1,
    agentCapabilities: { loadSession: true, promptCapabilities: { image: true, embeddedContext: true } },
    agentInfo: { name: "localcode", title: "LocalCode (mock)", version: "0.0.0" },
    authMethods: [],
  }),
  "session/new": (p) => {
    const kind = p._meta?.localcode?.kind ?? "code";
    if (kind !== "code" && kind !== "chat") throw badParams("kind is code or chat");
    if (kind === "code" && typeof p.cwd !== "string") throw badParams("cwd must be an absolute path");
    const sessionId = `mock-${nextSession++}`;
    // A chat has no folder: any cwd sent with it is ignored.
    sessions.set(sessionId, { kind, cwd: kind === "chat" ? "" : p.cwd, title: "New chat", mode: "build", updatedAt: Date.now(), log: [], cancelled: false });
    setTimeout(() => sendCommands(sessionId), 0);
    return { sessionId, modes: { currentModeId: "build", availableModes: kind === "chat" ? MODES.filter((m) => m.id === "build") : MODES } };
  },
  "session/load": async (p) => {
    const s = sessions.get(p.sessionId);
    if (!s) throw { code: -32002, message: "Unknown session" };
    for (const u of [...s.log]) write({ jsonrpc: "2.0", method: "session/update", params: { sessionId: p.sessionId, update: u } });
    // Like the core: the chat's commands come again with it.
    sendCommands(p.sessionId);
    return {};
  },
  "session/set_mode": (p) => {
    const s = sessions.get(p.sessionId);
    if (s?.kind === "chat" && p.modeId !== s.mode) throw badParams("A chat has no modes.");
    if (s) s.mode = p.modeId;
    setTimeout(() => update(p.sessionId, { sessionUpdate: "current_mode_update", currentModeId: p.modeId }), 0);
    return {};
  },
  "_localcode/chats/list": () => [...sessions].filter(([, s]) => s.log.length).map(([id, s]) => ({ id, title: s.title, cwd: s.cwd, mode: s.mode, kind: s.kind, updatedAt: s.updatedAt })),
  "_localcode/chats/delete": (p) => { sessions.delete(p.id); return {}; },
  "_localcode/chats/rename": (p) => { const s = sessions.get(p.id); if (s) s.title = p.title; return {}; },
  "_localcode/settings/get": settingsPayload,
  "_localcode/settings/set": (p) => {
    setSetting(p.id, p.value);
    if (p.id === "hub") setTimeout(agentsChanged, 0);
    return settingsPayload();
  },
  "_localcode/models/list": () => modelList(),
  "_localcode/models/set": (p) => {
    if (typeof p.model !== "string" || !p.model.trim()) throw { code: -32602, message: "model is required" };
    model = p.model;
    return modelList();
  },
  "_localcode/update/check": () => ({ latestVersion: "0.11.0", installMethod: "npm", updateCommand: "npm install -g localcode-agent" }),
  "_localcode/fs/complete": (p) => {
    const q = String(p.query ?? "").toLowerCase();
    return listFiles(p.cwd).filter((f) => f.toLowerCase().includes(q)).slice(0, 50);
  },
  "_localcode/info": () => ({ version: "0.0.0", configPath: "(mock)", workspaceDir: "(mock)" }),
  "_localcode/agents/list": () => agentsList(),
  "_localcode/agents/read": (p) => { const a = hubAgent(p.target); return { answer: a.answer, state: a.state }; },
  "_localcode/agents/send": (p) => {
    if (typeof p.text !== "string" || !p.text.trim()) throw badParams("text is required");
    const a = hubAgent(p.target);
    if (a.busy) throw { code: -32002, message: `${a.name} is still on your last message.` };
    a.busy = true;
    setAgentState(a, "working");
    setTimeout(() => { a.busy = false; setAgentState(a, "done", ANSWERS[a.name] ?? "Done."); }, 2500);
    return {};
  },
  "_localcode/skills/list": (p) => ({ skills: visibleSkills(p.cwd).map(skillRow), skipped: SKIPPED }),
  "_localcode/skills/get": (p) => {
    const k = visibleSkills(p.cwd).find((x) => x.name === p.name);
    if (!k) throw badParams(`No skill named ${p.name}`);
    const { name, description, scope, path, editable } = skillRow(k);
    return { name, description, body: k.body, path, scope, editable, truncated: false };
  },
  "_localcode/skills/set": (p) => {
    if (typeof p.enabled !== "boolean") throw badParams("enabled takes true or false");
    if (p.enabled) disabledSkills.delete(p.name); else disabledSkills.add(p.name);
    refreshCommands();
    return {};
  },
  "_localcode/skills/save": (p) => { const r = saveSkill(p); refreshCommands(); return r; },
  "_localcode/skills/delete": (p) => { const r = deleteSkill(p); refreshCommands(); return r; },
};

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === undefined) {
    const resolve = waiting.get(msg.id);
    if (resolve) { waiting.delete(msg.id); resolve(msg); }
    return;
  }
  if (msg.method === "session/cancel") {
    const s = sessions.get(msg.params?.sessionId);
    if (s) s.cancelled = true;
    return;
  }
  if (msg.id === undefined) return;
  if (msg.method === "session/prompt") return void prompt(msg.id, msg.params);
  const h = handlers[msg.method];
  if (!h) return write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  try { write({ jsonrpc: "2.0", id: msg.id, result: await h(msg.params ?? {}) }); } catch (e) {
    write({ jsonrpc: "2.0", id: msg.id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } });
  }
});
