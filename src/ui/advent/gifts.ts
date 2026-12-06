// What is behind each door of the advent calendar: the words, and what the door installs. Skills
// go in through the agent (_localcode/skills/save), themes into your own themes, settings through
// _localcode/advent/install, where the agent keeps what each gift writes. No skill reaches the
// network; each one only reads and runs what the user's own tools allow.

export type Kind = "preset" | "skill" | "look" | "game" | "finale";
export type InstallGift = "permissions-safe" | "hook-format" | "mcp-github" | "mcp-sqlite" | "threads-two" | "ollama-coder";

export interface SkillGift { name: string; description: string; body: string }
export interface ThemeGift { name: string; text: string }

/** What a door does when you take its gift. */
export type Action =
  | { kind: "skill"; skill: SkillGift }
  | { kind: "theme"; theme: ThemeGift }
  /** A setting the agent writes; `changes` is what you see before you agree. */
  | { kind: "install"; gift: InstallGift; changes: string; needs?: "model" | "db" }
  | { kind: "automation"; name: string; prompt: string; time: string; allow: string };

export interface Note {
  text: string;
  /** A command to copy. */
  code?: string;
}

export interface Gift {
  day: number;
  kind: Kind;
  title: string;
  /** One line: what it does for you. */
  line: string;
  action?: Action;
  /** What to know around the action, and what to do by hand. */
  notes: Note[];
  /** A door with a piece of its own: a game, a wallpaper, the year in code. */
  special?: "snake" | "snowball" | "stack" | "wallpaper-snow" | "wallpaper-cane" | "year";
}

export const KIND_LABEL: Record<Kind, string> = {
  preset: "Ready to use",
  skill: "Skill",
  look: "Something nice",
  game: "Game",
  finale: "Christmas Eve",
};

const skill = (name: string, description: string, body: string): SkillGift => ({ name, description, body: body.trim() + "\n" });
const theme = (_file: string, data: { name: string; base: string; snow: boolean; colors: Record<string, string> }): ThemeGift => ({ name: data.name, text: JSON.stringify(data, null, 2) + "\n" });
const json = (v: unknown) => JSON.stringify(v, null, 2);

const skillGift = (s: SkillGift, run: string): Pick<Gift, "action" | "notes"> => ({
  action: { kind: "skill", skill: s },
  notes: [{ text: "Then ask for it in your own words, or run it straight away in a chat:", code: run }],
});
const themeGift = (t: ThemeGift): Pick<Gift, "action" | "notes"> => ({
  action: { kind: "theme", theme: t },
  notes: [{ text: `It also works in the terminal: put the file into ~/.localcode/themes and type /theme ${t.name}.` }],
});

/* ── The skills ─────────────────────────────────────────────────────────── */

const COMMIT = skill("commit-message", "Write a commit message for the staged changes. Use when the user asks for a commit message or wants to commit what they changed.", `
Write one commit message for the changes that are staged.

1. Run \`git diff --staged\`. If nothing is staged, run \`git diff\` and say that you are describing unstaged changes.
2. Run \`git log --oneline -10\` and follow the style you see there (Conventional Commits like \`fix:\` and \`feat:\`, or plain sentences, the language too).
3. Write the message:
   - A first line of at most 72 characters that says what changes for the person using the project, not which files changed.
   - If the change needs it, a blank line and a short body: why, and anything a reviewer should know.
   - One change per message. If the diff holds several unrelated changes, say so and suggest how to split them.
4. Show the message in a code block. Do not commit unless the user asks you to.
`);

const EXPLAIN = skill("explain-error", "Explain an error message or a stack trace and fix it. Use when the user pastes an error, a failing command or a stack trace.", `
The user has an error. Find out why it happens and what to do.

1. Read the error closely. Name the kind of error in one plain sentence (for example "Node cannot find the module you import").
2. Find the place: follow the stack trace to the first frame in the user's own code, not in a library, and read that file around the line.
3. Find the cause. If you are not sure, check it: read the code it calls, the config, the installed version (\`package.json\`, the lock file). Say what you checked.
4. Answer in this order:
   - **What happened**, in one or two sentences.
   - **Why**, with the line that causes it.
   - **The fix**, as a change you can make now. Ask before you edit files.
5. If there are several possible causes, list them with the most likely first and how to tell them apart.
`);

const STANDUP = skill("standup", "Write a short standup update from the git history. Use when the user asks what they did yesterday, for a standup, a daily or a status update.", `
Write a standup update from what the user actually committed.

1. Find the user: \`git config user.email\`.
2. Read their commits since the last working day: \`git log --author="<email>" --since="yesterday 00:00" --date=local --pretty=format:"%h %ad %s"\`. On a Monday use \`--since="last friday 00:00"\`. If the user names a time span, use that.
3. Look at uncommitted work too: \`git status --short\`.
4. Write three short parts, in the user's language:
   - **Done**: what was finished, grouped by topic, in words a teammate understands. No commit hashes.
   - **Today**: the natural next steps, from open work and unfinished commits.
   - **Blocked**: only if something in the history points to it (reverted commits, "wip", failing fixes). Otherwise leave it out.
5. Keep it under 120 words. If there are no commits, say so instead of making something up.
`);

const REVIEW = skill("review", "Review a change for bugs, security problems and edge cases. Use when the user asks for a review of their changes, a diff, a branch or a file.", `
Review the change the user points to. Without a pointer, review \`git diff\` and \`git diff --staged\`.

Read every changed file around the change, not only the diff lines. Then check, in this order:

1. **Correctness**: does it do what it says? Off by one, wrong condition, a missing \`await\`, null or empty input, a case the change forgot.
2. **Security**: user input in SQL, shell commands, paths or HTML; secrets in code or logs; missing checks on who may do something.
3. **Edge cases**: empty lists, very large input, two calls at once, a network that fails, time zones.
4. **Tests**: is the new behaviour tested? Name the test that is missing.
5. **Readability**: only what really gets in the way, never style a formatter fixes.

Report only real findings, the most important first, each with the file and line, what goes wrong and a concrete fix. If the change is fine, say so in one sentence. Do not edit files unless asked.
`);

const REGEX = skill("regex", "Build, explain or fix a regular expression. Use when the user needs a regex, has one that does not match, or wants one explained.", `
Help with a regular expression.

1. Ask which language or tool it runs in (JavaScript, Python, grep, an editor) if the user did not say: the flavours differ.
2. Collect examples: at least three strings that must match and three that must not. If the user gave none, write them yourself and show them.
3. Write the regex, as simple as the job allows. Anchor it (\`^\` and \`$\`) when the whole string must match.
4. Explain it piece by piece, one line per part.
5. Check it: if you can run code, test the regex against all examples and show the result as a table (string, should match, does match). Fix it until every row is right.
6. Point out what it does not cover (for example international characters in names) instead of pretending it is complete.
`);

const PR = skill("pr-description", "Write a pull request description for the current branch. Use when the user wants to open a pull request or asks for a PR text.", `
Write a pull request description for the current branch.

1. Find the base branch: \`git rev-parse --abbrev-ref origin/HEAD\`, else \`main\`, else \`master\`.
2. Read what the branch adds: \`git log --oneline <base>..HEAD\` and \`git diff <base>...HEAD --stat\`, then the diff of the files that matter.
3. Look for a pull request template in \`.github/\` and follow it if there is one.
4. Otherwise write:
   - **Title**: one line, what changes for the user.
   - **What and why**: two to four sentences.
   - **Changes**: a short list, grouped by topic, not by file.
   - **How to test**: steps a reviewer can follow.
   - **Notes**: risks, migrations, anything left for later. Leave it out if there is nothing.
5. Do not invent issue numbers or test results. Show the text in a code block, ready to paste.
`);

const TESTFOR = skill("test-for", "Write tests for a function or a file. Use when the user asks for tests, wants something covered, or names a function to test.", `
Write tests for the code the user names.

1. Find how the project tests: the test runner in \`package.json\`, \`pyproject.toml\`, \`Cargo.toml\` or the like, and an existing test file to copy the style from (names, folder, how mocks are made).
2. Read the code under test and everything it calls that matters for its behaviour.
3. List the cases before writing: the normal case, the edges (empty, zero, one, many, very large), wrong input, and every branch of the code. Show the list.
4. Write the tests in the project's style, one behaviour per test, with names that say what is expected. Do not test private details that may change.
5. Run them. If one fails, find out whether the test or the code is wrong. Never change the code under test without asking, and never weaken a test to make it pass.
6. Report what is covered now and what is still not.
`);

const MEETING = skill("meeting-to-tasks", "Turn meeting notes or a chat into a clear task list. Use when the user pastes notes, a transcript or a long message and wants to know who does what.", `
Turn the user's notes into tasks.

1. Read the whole text first. Find every decision, every task and every open question.
2. Write the tasks as a checklist, each one:
   - starting with a verb ("Send the draft to ..."),
   - with the person, if the notes name one,
   - with the date, if the notes give one. Never invent people or dates.
3. Below the tasks, list **Decided** (what was agreed) and **Open** (questions nobody answered), each only if there is something.
4. Keep the wording of the notes where it matters (names, numbers, product names).
5. If the user wants the tasks in a file, offer \`TODO.md\` in the project and ask before writing it.
`);

const CHANGELOG = skill("changelog", "Write the changelog since the last release. Use when the user prepares a release, asks what changed since the last version, or wants release notes.", `
Write the changelog since the last release.

1. Find the last release: \`git describe --tags --abbrev=0\`. Without tags, ask the user from which commit to start.
2. Read the commits since then: \`git log <tag>..HEAD --pretty=format:"%h %s"\`, and open a commit's diff when its message does not say what changed for the user.
3. If there is a \`CHANGELOG.md\`, follow its format exactly.
4. Otherwise group the changes:
   - **New**: what users can do now that they could not before.
   - **Better**: what works better or faster.
   - **Fixed**: bugs that are gone, written as what works again.
   One line each, in words a user understands. Leave out changes nobody using the project notices (refactors, CI, dependency bumps without effect).
5. Show it in a code block. Ask before writing it into a file.
`);

/* ── The themes ─────────────────────────────────────────────────────────── */

const MULLED = theme("mulled-wine.json", {
  name: "Mulled Wine", base: "dark", snow: false,
  colors: { bg: "#170E10", panel: "#2A1A1D", text: "#EADBD6", muted: "#B59C98", border: "#3A2427", blue: "#E9A15F", green: "#A3CF8B", red: "#F07A7A", brass: "#F3C66C" },
});
const POLAR = theme("polar-night.json", {
  name: "Polar Night", base: "winter", snow: true,
  colors: { bg: "#07111A", panel: "#12212E", text: "#D6E4EE", muted: "#9DB2C2", border: "#1C3040", blue: "#6FE3C1", green: "#8BE38F", red: "#F07F86", brass: "#E8C873" },
});
const CANE = theme("candy-cane.json", {
  name: "Candy Cane", base: "light", snow: true,
  colors: { bg: "#FFF8F6", panel: "#F6E8E6", text: "#2B2023", muted: "#5E4B50", border: "#EBD6D4", blue: "#C8243A", green: "#1F7A45", red: "#9C1748", brass: "#8E600F" },
});


/* ── The doors ──────────────────────────────────────────────────────────── */

export const GIFTS: Gift[] = [
  {
    day: 1, kind: "preset", title: "A coding model for Ollama",
    line: "Your model, with a bigger memory and a calm hand for code, as a model of its own.",
    action: { kind: "install", gift: "ollama-coder", needs: "model", changes: "A new Ollama model, localcode-coder, made from the one you pick:\n\nPARAMETER num_ctx 32768\nPARAMETER temperature 0.2\nPARAMETER top_p 0.9\nPARAMETER repeat_penalty 1.05" },
    notes: [
      { text: "32k of context needs memory: on a computer with 8 GB, a 7B model or smaller is the right start." },
      { text: "Not on Ollama, or an older one? Make the same model by hand with a Modelfile:", code: "FROM qwen2.5-coder:7b\nPARAMETER num_ctx 32768\nPARAMETER temperature 0.2\nPARAMETER top_p 0.9\nPARAMETER repeat_penalty 1.05" },
    ],
  },
  { day: 2, kind: "skill", title: "commit-message", line: "The commit message, written from what you changed, in the style of your project.", ...skillGift(COMMIT, "/commit-message") },
  { day: 3, kind: "look", title: "Mulled Wine", line: "A warm theme for long evenings: deep red, cinnamon and candle light.", ...themeGift(MULLED) },
  {
    day: 4, kind: "preset", title: "Safe permission rules",
    line: "Tests and lint run without asking, changes ask, pushing and deleting never happen.",
    action: { kind: "install", gift: "permissions-safe", changes: json({
      allow: ["read", "run_tests", "shell(npm test)", "shell(npm run lint:*)", "shell(npm run build)", "shell(git status)", "shell(git diff:*)", "shell(git log:*)"],
      ask: ["edit", "shell(npm install:*)"],
      deny: ["shell(git push:*)", "shell(rm -rf:*)", "read(.env)", "read(.env.*)"],
    }) },
    notes: [{ text: "They join your own rules; nothing you have is removed. Edits ask even in a folder you trust, your .env files stay unread, and a push is always yours to make. Settings, Agent, Permission rules shows and changes them." }],
  },
  { day: 5, kind: "skill", title: "explain-error", line: "Paste an error, get the cause, the line and the fix.", ...skillGift(EXPLAIN, "/explain-error <paste the error here>") },
  { day: 6, kind: "game", title: "Snake on the thread", line: "For while your model thinks: collect the knots, do not bite your own thread.", notes: [], special: "snake" },
  { day: 7, kind: "skill", title: "standup", line: "What did I do yesterday? Your standup, written from your commits.", ...skillGift(STANDUP, "/standup") },
  {
    day: 8, kind: "preset", title: "Format on every edit",
    line: "Every file the agent touches is formatted right after, with your project’s own Prettier.",
    action: { kind: "install", gift: "hook-format", changes: json({ postToolUse: [{ match: "edit", run: "npx --no-install prettier --write {file}" }] }) },
    notes: [{ text: "--no-install uses the Prettier your project already has and never downloads one; a project without it simply skips the hook. Settings, Integrations, Hooks lists it." }],
  },
  { day: 9, kind: "look", title: "The L in the snow", line: "A wallpaper for your desktop and your phone, in the light of the winter theme.", notes: [], special: "wallpaper-snow" },
  { day: 10, kind: "skill", title: "review", line: "A careful second pair of eyes: bugs, security and edge cases, most important first.", ...skillGift(REVIEW, "/review") },
  {
    day: 11, kind: "preset", title: "GitHub in your chat",
    line: "Issues, pull requests and code search, without leaving the chat.",
    action: { kind: "install", gift: "mcp-github", changes: json({ github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } } }) },
    notes: [
      { text: "It needs a token: on github.com, Settings, Developer settings, Fine-grained tokens. Read access to your repositories is enough to start. Put it into your environment as GITHUB_TOKEN and restart LocalCode. The token never shows in the app." },
      { text: "Every GitHub call asks you first. Then try: “which issues are open with the label bug?”" },
    ],
  },
  { day: 12, kind: "skill", title: "regex", line: "A regex that works, explained piece by piece and tested on examples.", ...skillGift(REGEX, "/regex an email address, but no plus signs") },
  { day: 13, kind: "game", title: "Snowball bugs", line: "Bugs pop up in the snow. Hit them with snowballs before they get away.", notes: [], special: "snowball" },
  { day: 14, kind: "skill", title: "pr-description", line: "The text for your pull request, from the branch, ready to paste.", ...skillGift(PR, "/pr-description") },
  {
    day: 15, kind: "preset", title: "Two chats at once",
    line: "Two threads work side by side on one Ollama, instead of one after the other.",
    action: { kind: "install", gift: "threads-two", changes: json({ threads: { parallel: 2 } }) },
    notes: [
      { text: "Ollama has to answer two requests at once too. On Windows, run this, then quit and start Ollama again:", code: "setx OLLAMA_NUM_PARALLEL 2" },
      { text: "On a Mac:", code: "launchctl setenv OLLAMA_NUM_PARALLEL 2" },
      { text: "Each parallel chat needs its own memory for the context. If answers get slow, go back to 1 in Settings, Agent, threads at once." },
    ],
  },
  { day: 16, kind: "look", title: "Polar Night", line: "Deep blue with the green of the northern lights, and snow.", ...themeGift(POLAR) },
  { day: 17, kind: "skill", title: "test-for", line: "Tests for a function, in your project’s style, run until they pass for the right reason.", ...skillGift(TESTFOR, "/test-for parseDate in src/dates.ts") },
  {
    day: 18, kind: "preset", title: "Your database, read only",
    line: "Ask your SQLite data questions in plain words. The agent may look, never change.",
    action: { kind: "install", gift: "mcp-sqlite", needs: "db", changes: json({ sqlite: { command: "uvx", args: ["mcp-server-sqlite", "--db-path", "<the file you pick>"] }, deny: ["mcp__sqlite__write_query", "mcp__sqlite__create_table"] }) },
    notes: [
      { text: "It needs uv. The two deny rules take away the tools that could write; every read still asks, with the query on the card." },
      { text: "Postgres instead? This server only ever runs read-only transactions; add it in Settings, Integrations, MCP servers:", code: "npx -y @modelcontextprotocol/server-postgres postgresql://localhost/mydb" },
    ],
  },
  { day: 19, kind: "skill", title: "meeting-to-tasks", line: "Paste the notes of a meeting, get who does what by when.", ...skillGift(MEETING, "/meeting-to-tasks <paste the notes>") },
  { day: 20, kind: "game", title: "Stacktrace", line: "Falling blocks of code. Fill a line, it compiles and goes away.", notes: [], special: "stack" },
  { day: 21, kind: "skill", title: "changelog", line: "Release notes since your last tag, in words your users understand.", ...skillGift(CHANGELOG, "/changelog") },
  {
    day: 22, kind: "preset", title: "A morning check",
    line: "Every weekday morning the tests run, and a chat tells you what broke overnight.",
    action: { kind: "automation", name: "Morning check", prompt: "Run the tests. If any fail, find out why and summarise it in a short list. Change nothing.", time: "08:00", allow: "npm test" },
    notes: [{ text: "Only npm test runs on its own; anything else waits for you in the run’s chat. It runs while LocalCode runs, and a morning you missed runs once when you start it." }],
  },
  { day: 23, kind: "look", title: "Candy Cane", line: "A light theme in red and white, and the L as a candy cane for your phone.", ...themeGift(CANE), special: "wallpaper-cane" },
  { day: 24, kind: "finale", title: "Your year in code", line: "Your 2026 from your own commits, as a card to keep or share. And every skill and theme at once.", notes: [], special: "year" },
];

/** Every skill and theme of the calendar, for the gift on the 24th. */
export const ALL_SKILLS: SkillGift[] = [COMMIT, EXPLAIN, STANDUP, REVIEW, REGEX, PR, TESTFOR, MEETING, CHANGELOG];
export const ALL_THEMES: ThemeGift[] = [MULLED, POLAR, CANE];
