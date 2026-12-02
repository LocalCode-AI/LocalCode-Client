<p align="center">
  <img src=".github/readme/logo-christmas.png" width="112" alt="The LocalCode Desktop icon for the holidays: the white L on its dark rounded tile, wearing a Santa hat" />
</p>

<h1 align="center">LocalCode Desktop</h1>

<p align="center">
  <b>The LocalCode coding agent in a desktop window, with the model on your own machine.</b>
</p>

<p align="center">
  <a href="#download-and-install">Download</a> &nbsp;|&nbsp;
  <a href="https://github.com/LocalCode-AI/LocalCode">LocalCode CLI</a> &nbsp;|&nbsp;
  <a href="https://github.com/LocalCode-AI/LocalCode-Client/releases">Releases</a>
</p>

<p align="center">
  <b>&#10052;&#65039; Winter edition</b><br />
  <sub>The pictures show the Winter theme, the holiday look with snow that comes on by itself in December. Dark and Light are one click away in Settings, see <a href="#themes">Themes</a>.</sub>
</p>

<p align="center">
  <img src=".github/readme/hero.png" width="880" alt="LocalCode Desktop in the Winter theme, snow falling over a deep night blue, in the middle of a chat. The sidebar has the areas Chat, Code and Agents and lists project chats by folder (api-server, website). The chat asks to fix a crash when config.json has no port; below it, four tool steps on a thread (read src/config.ts, search for loadConfig, edit src/config.ts, run npm test), then the answer with a TypeScript code block, and the message box with a little snow on its top edge." />
</p>

## What it is

LocalCode Desktop is a window for [LocalCode](https://github.com/LocalCode-AI/LocalCode), the open source coding agent that runs against a local model in Ollama, LM Studio or any OpenAI compatible server (llama.cpp, vLLM, Jan, LocalAI). It is the same agent as the CLI, not a second one: it reads and edits the code in a project folder, runs commands and tests, and asks before it changes anything. Tools, modes, permissions, skills and settings all come from LocalCode itself, and the app reads the same settings and skills as the CLI. The installer brings the agent and its own Node, so the only other thing you need is a model server.

## Features

### A thread you can follow

Every turn hangs off one thread. The model's thinking, each read, search, edit and command, and the answer appear as they happen, each step with its result. An edit arrives as a diff in a permission card: **Allow** (Enter), **Always allow in this folder**, or **Deny** (Esc). A command or a tool such as `run_tests` also offers **Always allow** just for itself ("Always allow npm test"), which adds a permission rule instead of trusting the whole folder. Commands the agent counts as dangerous always ask first, unless one of your rules names the command exactly. When an edit has several parts, each part has a small knot at the edge of the diff: click it to leave that part out (it dims and is struck through), click again to take it back. The card counts them ("2 of 3 changes") and **Allow selected** (Enter) writes only the parts you kept; the agent hears which ones you left out.

On a longer task the agent keeps a to-do list, and it sits on the thread as a quiet card: a knot per step, hollow while open, blue while it runs, a green check once it is done. The card ticks off in place instead of appearing again. Chats with Claude Code and Codex show their plans the same way.

For a wide search or a question that needs many files read, LocalCode hands the work to a subagent, which keeps the model's context small. Its step opens a branch of its own, one indent to the right, where the subagent's steps come in as live knots. Once it is done the branch folds back into its row and the first lines of its report show; click the row to see the steps and the whole report again. When a step of a subagent needs your answer, the branch opens and the card says which subagent asks.

Went the wrong way? Hover one of your messages and click **Rewind to here**. It asks how far to go back: **Chat and files**, **Chat only** or **Files only**, and says how many files go back. If you changed one of them yourself since the agent did, it names the file first. The turns from that message on glide away and the message lands in the box again, ready to edit and send. Files go back to how they were before that message, also after a restart. Chats with Claude Code or Codex have no rewind: their history lives in that agent, and LocalCode cannot take messages out of it.

<p align="center">
  <img src=".github/readme/thread.gif" width="760" alt="A chat running live in the Winter theme: the question appears, the agent thinks, reads src/config.ts and searches for loadConfig. A permission card opens with a diff that adds default values for port and host, the change is allowed, the tests run, and the answer streams in with a code block." />
</p>

### Chats by project

The sidebar groups chats by project folder, and a search field filters them. Hover a chat for its menu: pin it to the top of its area, rename it, export it as Markdown, copy its folder path or delete it. Ctrl+K (Cmd+K on macOS) opens a palette for chats, commands and settings, Ctrl+N starts a new chat and Ctrl+B hides the sidebar. Drag the sidebar's edge to make it wider or narrower (double click for the usual width, or drag it all the way left to hide it); it keeps that width. Switching chats moves the old one out and the new one in, in the direction of the list, so you keep your place.

The search looks inside the chats too, LocalCode's and those with other agents: from the second letter on, the sidebar lists under the title matches the chats whose messages or answers have every word ("In messages"), each with the line it was found in and the words lit up. The palette (Ctrl+K) shows the same hits as their own section. Enter or a click opens the chat right at that place, the word lit up and a ring of light round it that fades once; Ctrl+click opens it beside the open chat. The agent reads the chats on your computer and keeps them in memory until they change, so the search stays quick with thousands of chats; nothing is sent anywhere.

<p align="center">
  <img src=".github/readme/chat-switch.gif" width="760" alt="Switching between two chats in the api-server folder, in the Winter theme. Fix the crash slides out as Rate limit the login route comes in, and switching back reverses the direction." />
</p>

### Side by side

Open more chats next to the one on screen: Ctrl+click it in the sidebar (Cmd+click on macOS), pick **Open to the side** in its menu, or drag it into the window. Up to six chats share the window as a grid: three side by side, and a second row when the window is high enough (2 by 2, 3 by 2). Each tile has its own header, conversation and message box, and the one you click into is the open chat, marked by a blue line under its header. Drag the lines between tiles and between the rows to resize them (double click evens them out, the arrow keys work too), drag a tile by its title onto another tile to move it there, and close a tile with its x. A double click on a tile's header, its expand button or Ctrl+Shift+M lets the tile fill the window on its own, and the same brings the grid back. Chats keep working while another tile has the focus; their knot in the sidebar shows when they work or wait for you. Below 1100 px of window width only the focused chat shows, a low window has one row, and the tiles come back when there is room again. Reloading the window keeps the grid as it was; a new start of the app begins with one chat.

### Overview

**Overview** at the foot of the sidebar (also Ctrl+Shift+O or the command palette) shows every chat that works, waits for you or finished in the last hours as a tile: its knot, title, model or agent, folder and branch, its newest step and how many of its to-dos are done. A chat that waits for a permission shows the step with **Allow** and **Deny** right on its tile (once only; a risky step and "always" stay in the chat itself). Click a tile to open the chat, Ctrl+click to open it beside the one that is open. Threads of a coordinator stand together under it. Escape closes the overview.

### Usage

**Usage** at the foot of the sidebar (also the command palette or `/usage` in the message box) shows what LocalCode counted on this computer for today, 7 or 30 days: turns and their time, tokens written and read, files changed, then tokens per day as columns (today in blue), each model's median speed and the tool calls by kind as ranked bars, and the chats by area, chats with other agents included. Point at a column or a bar, or move through the days with the arrow keys, to see its numbers; **Table** shows each chart as a table. The numbers come from the chats the agent keeps anyway; nothing is sent anywhere. Where a number was never recorded (older turns have no model and no time of their own) the page leaves it out and says so.

### Automations

**Automations** at the foot of the sidebar (or in the command palette) runs tasks on their own while LocalCode is open: a prompt, `/review` or one of your own commands, in a project folder, daily or on weekdays at a time, every few hours, or once. Each run starts a new chat named after the automation and the time, so you read what it did and go on from there. The page lists each automation with a knot for its last run (green done, red failed, brass when a run waits for you, breathing blue while one runs), its schedule, its next run and a link to the run's chat (Ctrl+click opens it beside). **Run now** starts one at once, the switch turns one off. Click a row to edit it in place, with the runs it made below.

You choose what a run may do without asking: file changes, shell commands, git, web requests, or single commands such as `npm test`. Everything else waits for your answer in the run's chat, with a notification when the window is in the background; it is never allowed on its own. You also get one when a run is done or fails. A time that passed while the app was closed runs once when it opens again, marked as late. A reload of the window keeps runs going, with their questions, and keeps the page and an automation you were writing. Automations are kept by the agent (`~/.localcode/automations.json`), so `localcode automations` in a terminal lists, adds and runs the same ones.

### Review the changes

Once the agent changed files in a project chat, its header shows how many lines it added and removed, like **+12 −3**. Click it and the changes slide in at the chat's right edge: every file the agent changed in this chat, each change numbered, unified or, where there is room, old and new side by side. Click a line number to comment on that line, Shift+click another to take the lines between; your comments wait under their lines until you click **Send to agent**, which sends them as one message of yours with the file, the lines and what you wrote (while the agent works, it waits for the turn to end). **Revert** next to a change takes just that change back, the button at a file's row the whole file (a file the agent made goes away); both ask first, and a file that changed since you looked is never overwritten. In a chat on a branch of its own the view shows everything the branch changed, also what shell commands wrote. The open view and comments not sent yet survive a reload of the window. The terminal's `/diff` shows the same.

### A branch of its own

In a git repository, a new project chat offers **Separate branch**. With it on, the first message starts a new branch `localcode/<name>` in a folder of its own (a git worktree in `~/.localcode/worktrees`, outside your repository), and the agent works there. Your folder stays as it is. The branch shows in the chat's header; its menu reviews the changes file by file, merges them into the branch they came from (it asks first and merges nothing when the two conflict), keeps the branch and removes its folder, or discards both. Nothing is merged, pushed or deleted on its own.

### Threads

Type `/threads` and a bigger goal in a project chat, and that chat becomes a coordinator: the model proposes threads, and the plan shows as a card at the end of the chat. Change a thread's title, task or who does it (LocalCode, or Claude Code, Codex and the other agents), add or remove threads, then **Start**. Each LocalCode thread is a chat of its own on a branch of its own; another agent's thread works in your folder. As many run at once as **Settings > Agent > threads at once** allows (1 by default, since a local model serves one request at a time; Ollama serves more with `OLLAMA_NUM_PARALLEL`), the rest wait in line on the card. Each row has a knot that breathes blue while the thread works, turns brass when it waits for you and becomes a green check once it is done, with its branch, its latest step and its state. Click a row to open the thread, Ctrl+click (Cmd+click) to open it beside the coordinator; the branch badge on a row reviews, merges, keeps or discards that thread's branch. A thread's permission card is in its own chat, and the coordinator says that it waits. Once all threads are done the coordinator sums up. In the sidebar the threads sit right under their coordinator, and the card comes back after a restart of the app or a reload.

### Dev servers in the background

When the agent starts a command that keeps running, like a dev server or a watcher, it sits above the message box as a small chip with a live knot and its runtime. Open it for the newest output, stop it with one click, or put a finished one away. It asks like any other command, and it ends with the chat or the agent, child processes included.

### Preview

When a dev server prints its address (`http://localhost:5173/` and the like), its chip offers **Open preview**, and the page opens in a panel at the right edge of the window, beside your chats. The panel has back, forward and reload, an address bar, **Open in your browser** and three sizes: **Wide** fills the panel, **Phone** (390 px) and **Tablet** (820 px) keep their width and scale down to fit. Drag its left edge to make it wider (a double click brings back the usual width); in a narrow window it lies over the chats. Ctrl+Shift+P (Cmd+Shift+P on a Mac) or the command palette opens it for an address you type, such as `localhost:5173` or just `5173`. A step that wrote or read an HTML page, an SVG, a picture or a Markdown file has **Open in preview** at its end: the page shows with its styles, scripts and pictures, and Markdown is drawn by the app. A reload of the window keeps the preview as it was.

The preview is for this computer only. It opens `localhost`, `127.0.0.1` and `[::1]` on any port and refuses every other address, also when a page tries to go there by itself (the window's content policy allows frames for these hosts only). The page runs in a sandboxed frame on its own origin: it cannot navigate the window, open new windows, download files or reach the app, and the app's commands refuse it. Project files come from a small file server of the agent's own, on 127.0.0.1 with a random secret in the address, for the chat's folder only: no dot files or dot folders (`.env`, `.git`), no way out of the folder, and a page shown from there loads nothing from the internet.

### A terminal under the chat

Ctrl+J (Cmd+J on a Mac, Ctrl+` works too), the terminal button in a project chat's header, `/terminal` or the command palette opens your own shell under the chat: PowerShell (pwsh when it is installed) on Windows, your login shell on macOS and Linux. It starts in the chat's folder, or in its worktree when the chat has a branch of its own; a quick chat's terminal starts in your home folder. Several terminals sit side by side as tabs, each with a knot that is green while its shell runs and red when it ended with an error; + opens another one, a middle click or Delete closes one. Drag the edge above it to make it taller (the arrow keys work on the focused edge too, a double click brings back the usual height), or pull it all the way down to hide it. Colours follow the theme, your own themes included.

Copy with Ctrl+Shift+C, or Ctrl+C while text is selected (Cmd+C on a Mac); paste with Ctrl+V. In the terminal, keys such as Ctrl+K or Ctrl+B are the shell's, not the app's. With text selected, **Send selection to chat** puts it into the message you are writing, as a code block; nothing is sent until you send it.

The terminal is yours alone: the agent cannot read or type into it, and nothing of it goes to the model unless you send it. Closing a tab ends its shell and everything started from it (on Windows they share one job object, so a dev server started there ends too); closing the app ends them all. Reloading the page leaves them running, and the terminals come back with their output.

### Talk to it while it works

The message box stays open while the agent works. Enter queues what you type: it waits above the box as a quiet card and goes out when the turn ends, in the order you wrote it. Edit or remove a waiting message there. Ctrl+Enter (Cmd+Enter on a Mac) steers instead: the agent gets the message before its next step, and it shows on the thread as you, steering. Stop leaves the queue paused rather than dropping it, and Resume sends it on. A steer that came after the agent's last step runs right after, so nothing you type is lost. Chats with Claude Code, Codex and the other agents wait for their turn as before.

### Goals over many steps

Type `/goal` and what you want reached (for example `/goal make all parser tests pass --steps 10 --time 30m`), and the agent works toward it on its own, turn after turn. After each turn a short check asks the model whether the goal is reached; if not, the next turn starts with what is still missing. The goal sits above the message box as a quiet card: its knot breathes blue while it works, turns brass when it waits on you (paused, or a permission question) and green once it is met, with the step it is on, its budget and what the last check found. A hairline along its foot fills as the budget is used. Pause, Resume, Edit and Clear are on the card; a goal that used up its budget offers more steps (or time, or tokens). Stop pauses it too. The goal is kept with the chat and comes back paused after a restart. Chats with Claude Code, Codex and the other agents have no goals.

### Side questions and forks

A quick question on the side: type `/btw` and the question (or press Ctrl+Shift+B, Cmd+Shift+B on a Mac). The answer comes in a floating card over the chat, even while the agent works. The model sees the chat but gets no tools, and neither the question nor the answer joins the chat, so its context stays as it was. Ask a follow-up in the card's own field (it sees your earlier side questions), page back with the arrows, and click **Ask in the chat** to send the question to the chat for real. Escape closes the card.

Want to try another way without losing this one? Hover one of your messages and click **Fork from here**, pick **Fork** in a chat's menu in the sidebar, or type `/fork` (also `/branch`, `/fork 2` for up to your second message). The chat up to there is copied into a new chat named "... (fork)", which opens (Ctrl+click opens it beside); the original stays as it is. A fork copies the conversation, not your files. A chat on a branch of its own asks where the fork works: in your folder, or on a new branch that starts where this one is, with its changes. While a turn runs, a fork takes what is finished. Chats with Claude Code, Codex and the other agents have neither.

### The message box

Type `@` to mention a file from the project, `/` for commands and skills, or attach files with the clip. Your own commands (Markdown files in `~/.localcode/commands` or a trusted project's `.localcode/commands`) are in the `/` list too. The chat header holds the mode (Build, Plan or Debug), the model and, for a model that can think (Qwen3, DeepSeek R1, gpt-oss and the like), a small **Thinking** switch: auto, on or off, or low, medium and high for gpt-oss. It is set per chat (also with `/think`), and it only shows where the model server really understands it (Ollama, LM Studio 0.4.8 or newer, llama.cpp). The box shows how much of the model's context the chat already uses. Click the count (or type `/context`) to see what fills it: system prompt, project rules, skills, tools, the conversation and attached files, each on one bar and in numbers.

### Dictation

Speak instead of typing: the mic next to the clip (or Ctrl+Shift+D, Cmd+Shift+D on a Mac, also in the command palette) records, a calm meter and the time show while it does, and a second click stops it. The audio goes to your own Whisper server and the text lands in the message box where the cursor was, not sent, so you can edit it first. Escape drops a recording. Switching to another window ends the recording and transcribes what you said; reloading the window drops it, but a transcription already under way still arrives after the reload.

Set the server in Settings, Integrations, Voice: its address (any OpenAI compatible `/v1/audio/transcriptions`, such as speaches or LocalAI; for whisper.cpp's `whisper-server` use `http://127.0.0.1:8080/inference`), the model name it knows and the language (Auto, German or English). Until an address is set the mic stays dim and leads to that setting. The microphone is asked for only the first time you use it; if you deny it, the app says where to allow it. The audio is kept in memory only, never saved, and goes to that address alone (the agent sends it, redirects are not followed). Nothing is downloaded.

### Skills and settings

The Skills page lists your own skills and the current project's. Turn each one on or off, open it to read or edit it, or write a new one. Enabled skills also show up as `/` commands. Settings opens as a dialog over the chat, with a section for each part (Model and server, Agent, Interface, Integrations, Desktop), small groups inside each section and a search across all of them. It has everything the agent can be configured with: the model server (LM Studio, Ollama or OpenAI compatible) and its address, the model, temperature, answer length, how tools are called, trusted folders, permission rules, animations and the update check. Settings > Agent > Memory lists your notes for every project (the bullet points of `~/.localcode/LOCALCODE.md`), adds one with the field below the list and removes one with its button; Open file opens the file for the rest of its text. These notes go with every task, in every project and in quick chats, and where a project's own rules say otherwise, the project wins. `/remember --global <note>` in the message box adds one too. Settings > Agent > Permissions > Rules lists your permission rules (deny, ask, allow; for example `shell(npm test)`, `edit(src/**)` or `git`), removes one with its button and adds one with the field below the list. Settings > Desktop shows the app's version and the agent's, checks for updates and has the switch for notifications. Settings > Integrations > Hooks lists the hooks the agent runs (your own and the open project's, with a note when the folder is not trusted), and Open file opens your config file to change them. Settings > Integrations > MCP servers lists the MCP servers the agent uses (yours and the open project's) with their state: a green knot when connected, blue and breathing while it starts, red with the reason when it failed. Each shows what it runs, how many tools it has and a switch to turn it on or off; switching on a project's server also allows it to start. Servers are added in the agent's config file or the project's `.mcp.json`. **Add browser** below the list adds Microsoft's Playwright MCP server, so the agent can open and use web pages: the button first shows the exact command (`npx @playwright/mcp@0.0.86 --isolated`, version pinned, browser profile kept in memory), who makes it (Microsoft, Apache-2.0) and what it needs (Node.js 20 or newer; npx downloads the package the first time it starts), and only **Add and start** adds it. Nothing is installed or started before that. When the agent wants to use one of their tools, the permission card shows the server, the tool and its arguments, with "Always allow this tool".

<table>
  <tr>
    <td width="50%"><img src=".github/readme/skills.png" alt="The Skills page in the Winter theme: three of your own skills (commit-message, test-first, deploy-notes) and one project skill (release-notes), each with a description and an on/off switch." /></td>
    <td width="50%"><img src=".github/readme/settings.png" alt="Settings as a dialog over the chat: sections on the left (Model and server, Agent, Interface, Integrations, Desktop) with a search field, and the Interface section on the right with Appearance (the theme, set to Winter, and the Snowfall switch), Motion and Updates." /></td>
  </tr>
</table>

### Themes

Settings > Interface > Appearance has three themes: **Dark**, the original; **Light**, warm paper with dark ink; and **Winter**, a clear winter night with a festive greeting and snow on the logo. Winter is the default from December to Epiphany unless you picked another. Its snow plays along: flakes make room for your pointer and a quick move blows them away, a click whirls a few up, snow settles on the message box and shakes off as you type, and sending blows it away. Snowfall has its own switch, stops with animations off and pauses while the window is hidden.

<table>
  <tr>
    <td width="50%"><img src=".github/readme/theme-dark.png" alt="The Dark theme, the original look: a calm dark room with the chat with Claude Code and its steps on the thread." /></td>
    <td width="50%"><img src=".github/readme/theme-light.png" alt="The Light theme: warm white paper and dark text, the same chat with Claude Code and its steps on the thread." /></td>
  </tr>
</table>

<p align="center">
  <img src=".github/readme/winter.gif" width="760" alt="Winter theme: the pointer sweeps through the falling snow and the flakes make room for it, a click whirls some up, typing Merry Christmas shakes snow off the message box and sending blows the rest away while Claude Code answers." />
</p>

#### Your own themes

Under the three themes, **New theme** starts a copy of Dark, Light or Winter and puts it in use. Its editor opens right there: a name and nine colours (background, surfaces, text, muted text, lines, blue, green, red and brass), each with a colour picker and a hex field. Every change shows at once on the app behind the dialog, and **Hold to peek** hides the dialog while you hold it. The rest of the palette (hover, the dim text tones, the floating cards, the dimmer behind dialogs, the label on the blue button) is worked out from your colours and kept readable. A contrast check names every text colour below WCAG AA (4.5:1) and offers the nearest colour that passes. Each theme has its own snowfall switch; the font stays the same. **Duplicate**, **Export**, **Delete** and **Import** do what they say. Your themes are kept in the app, like its other settings.

A theme file is plain JSON with colours only, the same format the terminal reads from `~/.localcode/themes/`, so a theme you export here works there too:

<!-- theme-example -->
```json
{
  "name": "Harbor",
  "base": "dark",
  "snow": false,
  "colors": {
    "bg": "#0F141A",
    "panel": "#1B232C",
    "text": "#D5DCE3",
    "muted": "#9EAAB6",
    "border": "#27313B",
    "blue": "#5CB3FF",
    "green": "#7FD3A6",
    "red": "#F07F86",
    "brass": "#E6BE6A"
  }
}
```

`base` is `dark`, `light` or `winter` and decides the material and the seasonal touches. Every colour is a hex value (`#RRGGBB` or `#RGB`); a missing one comes from the base, anything else in the file is ignored, and a value that is not a hex colour refuses the file.

### Notifications

When LocalCode is in the background and a chat is done, a chat waits for your answer to a permission question, or an automation's run fails, your system shows a notification such as "Done in Fix the login bug". Events close together come as one notification. A click brings the window forward and opens that chat. Notifications only name the chat (or the agent in a chat with Claude Code, Codex and the others), never what was said. The system asks once whether LocalCode may show them, and Settings > Desktop > Notifications turns them off. On Windows a click works while the notification is on screen, not from the notification center.

### In the tray

Closing the window (its close button or Alt+F4) hides it, and LocalCode keeps running in the tray (on macOS in the menu bar): running chats, background commands, threads, goals and automations keep working, and notifications still come. The first time, a notification says so. A click on the tray icon, or "Open LocalCode" in its menu, brings the window back as it was; starting LocalCode again does the same instead of opening a second app. "Quit LocalCode" in the tray menu, Ctrl+Q in the window (Cmd+Q on a Mac) or the command palette quits for real: running tasks are stopped and the agent ends cleanly, as closing the window used to do. Updates and restarts still quit for real, and LocalCode Setup asks a running LocalCode to quit the same way. Settings > Desktop > Tray turns "Keep running in the tray when closed" off, and closing the window quits again. A LocalCode started with its own `LOCALCODE_HOME` (tests, a second profile) runs on its own and does not take over the window of another.

### Quick entry

Ctrl+Alt+Space opens a small LocalCode window over whatever app you are in, also from "Quick entry" in the tray icon's menu and in the command palette. Type a question and press Enter: the answer streams below, on a short thread whose knot shows what the chat is doing. Next to the question you pick where it goes, a quick chat (no folder, no tools) or one of your recent project folders; the choice is remembered. Further questions in the window are follow-ups in the same chat, Ctrl+N starts over, and "Open in LocalCode" (Ctrl+O) brings the main window forward with that chat open. A picture pasted with Ctrl+V goes along with the question (PNG, JPEG, GIF or WebP, up to 8 MB). Esc closes the window, and so does a click into another window unless you turn that off. When the agent asks for permission, the window says so and "Answer" takes you to the question in LocalCode.

The chat is a normal LocalCode chat: it shows in the sidebar, and the main window runs it, so a reload of either window loses nothing. Settings > Desktop > Quick entry turns the shortcut off, records another one from the keys you press, and says when another app already has it. Only that one shortcut is registered with the system, nothing else you type is read, and no keys are sent to other apps. Shortcuts the system or most apps use for their own commands (such as Alt+Space or Ctrl+C) are refused. The shortcut works while LocalCode runs. For test runs and screen recordings, `LOCALCODE_NO_GLOBAL_SHORTCUT=1` keeps it off.

### A short intro

At launch the L of the logo draws itself, the name comes in, and both settle onto the sidebar while the app appears underneath. It never blocks: the app is ready from the first frame. Animations follow the system's reduced motion setting and can be turned off in Settings.

<p align="center">
  <img src=".github/readme/intro.gif" width="640" alt="The launch animation in the Winter theme: a vertical line draws the L, the name LocalCode and the line Your code, on your machine fade in, then the logo moves onto the sidebar as the app fades in under the falling snow." />
</p>

### A tour on the first start

The first time LocalCode opens, a short tour walks through the window in seven steps: the three areas, New chat and project folders, the message box (`/` for commands, `@` for files), the permission card, other agents and Settings. The app dims, a soft light rests on each part, and a small card beside it explains it; the light glides from part to part. Arrow keys and Enter step through, Escape skips. It comes once and never after an update; "Show the tour" in the command palette (Ctrl+K) or Settings > Desktop > Tour brings it back. To look at it without a fresh install, start a build with `LOCALCODE_DEMO_TOUR=1`: it then shows on every start and never marks itself as seen.

### Agents that talk to each other

The Agents area, next to Chat and Code, holds your chats with other coding agents: Claude Code, Codex, Gemini CLI and opencode. Pick one, pick a folder, and it opens in the same chat window as LocalCode's own chats, with its steps, diffs and permission cards. Each agent shows whether it is installed and what it needs, and its chats stay in the list after a restart. Where an agent can pick up its own session again, it remembers the conversation too.

The agents talk to each other. Each one LocalCode starts gets tools to list the others, message one and read its answer, so Claude Code can hand Codex a review and wait for the result. The message shows up in the other agent's chat, marked with who sent it, and it never comes with your permission: the other agent still asks you before it changes anything.

<p align="center">
  <img src=".github/readme/agents.gif" width="760" alt="Claude Code gets the task to make the health route report degraded and to ask Codex for a review. It reads and edits the file, calls agent_send codex, gets the review back, adds the log line Codex asked for and answers. Then the Codex chat opens: the message from claude is there, with Codex reading the file and writing its review. Winter theme." />
</p>

Under each agent, "found on this computer" lists every Claude Code, Codex, Gemini CLI and opencode session still on your disk, from the terminal, the Claude desktop app or an editor, with the ones still open marked green. The sidebar search finds them too. A click opens one here with its whole history, and your next message continues it. A session still open in a terminal keeps coming in: the header says "Following the terminal session" with a green knot, and each new step shows up as it happens there. Once you write in the app, the chat is yours and goes on through the agent. A chat that another agent starts is named after its first message.

<p align="center">
  <img src=".github/readme/sessions.gif" width="760" alt="The Agents area lists sessions found on this computer under Claude Code and Codex, marked cli or app and with their age. A click on Speed up the checkout page opens it with its prompt, steps and answer; then a search for flaky finds Fix the flaky login test, which opens the same way. Winter theme." />
</p>

The LocalCode agent also includes a hub that only listens on your own computer. Chats can list the other chats, send one a prompt and read its answer, and other coding agents can join through `localcode agents`. The sidebar shows who is running under "on this computer". Each chat still asks its own user before it runs tools.

## Download and install

Installers for Windows, macOS and Linux are on the [Releases](https://github.com/LocalCode-AI/LocalCode-Client/releases) page.

| System | File |
| --- | --- |
| Windows 10 or later | `LocalCode-Desktop-Setup-<version>.exe`, LocalCode Setup (see below). Also there: `LocalCode_<version>_x64-setup.exe`, the plain setup it carries, and `LocalCode_<version>_x64_en-US.msi` for managed installs |
| macOS 13.5 or later | `LocalCode_<version>_universal.dmg`, one app for Apple Silicon and Intel. Its window shows where to drag it |
| Ubuntu 22.04, Debian 12 or newer | `LocalCode_<version>_amd64.AppImage` (runs without installing) or `LocalCode_<version>_amd64.deb` |

`SHA256SUMS.txt` in each release lists the checksum of every file.

**LocalCode Setup** is the Windows installer in the app's own look: the intro plays, a welcome says what it will do ("Install", or "Update to 0.3.0" when an older version is there), Options holds the folder, a desktop shortcut and "Start LocalCode when done", and the install runs on a thread with a knot for each step (Prepare, Copy, Shortcuts, Done) that turns into a check. It carries the plain NSIS setup of the same version, checks its SHA256 before it runs it, and runs it silently for your account, so there is no admin prompt and the uninstaller, the Start menu entry and the app's own updates work as with that setup. The folder is the one the plain setup uses, `%LOCALAPPDATA%\LocalCode`, or wherever LocalCode is installed already. If LocalCode is open, the setup asks before it closes it, the way its close button would. To see it without installing anything, start it with `--demo` (or `--demo=update` for an update over an open older version): the whole flow plays, and nothing is installed, closed or written apart from the webview's working folder in the temp folder.

**You need a model server.** Install [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai) and load a model, or run any server with an OpenAI compatible API (llama.cpp's `llama-server`, vLLM, Jan, LocalAI). LocalCode starts with Ollama on `localhost:11434`; pick LM Studio, OpenAI compatible (`localhost:8080/v1`), another address or another model in Settings. If your OpenAI compatible server wants an API key, set `LOCALCODE_API_KEY` before you start the app, or `"apiKey"` under `"llm"` in `~/.localcode/config.json`.

**First start.** The apps are not code signed yet:

- **Windows:** SmartScreen may say "Windows protected your PC". Click "More info", then "Run anyway".
- **macOS:** the app is ad-hoc signed, so macOS reports an unidentified developer. On macOS 13 and 14, right-click LocalCode in Applications and choose Open, then Open again. On macOS 15 and later, try to open it once, then click "Open Anyway" in System Settings > Privacy & Security.

The Linux builds are made on Ubuntu 22.04 and need glibc 2.35 and webkit2gtk 4.1. macOS 13.5 is the floor of the bundled Node 24.

### Updates

LocalCode updates itself from the releases of this repository. At start, at most once every 6 hours and only while the update check is on in Settings, it looks at the newest release. Only real versions are offered, never the `main` prerelease. The agent comes with the app and is updated with it.

- **A newer version** is announced once in a card of its own: "LocalCode 0.1.1 is ready", what you have now, and the release notes grouped under New, Fixed and Faster (the first few, with "Show all"). "Update now" starts it, "Later" closes the card. A quiet banner stays ("LocalCode v0.1.1 is available", with "What's new", "Update" and "Later"); its Later hides that version until a newer one comes out. "Check for updates" in Settings opens the card again.
- **Update now** downloads it and checks its signature. The card shows the way on a thread with a knot for each step (Download, Verify, Ready): the line grows with the download, the megabytes count up, and each step gets its check. "Hide" closes the card while the banner keeps the progress. The app only installs updates signed with the LocalCode release key, whose public half is built into it. The signature also names the version it was made for, so an older release cannot be passed off as a newer one. An update that fails the check is not installed ("The update could not be verified and was not installed."). A download that gets no data for a minute is cancelled; the step where it stopped turns red and the card and the banner offer "Try again".
- **Restart to update** stops running tasks the same way closing the window does. The app says goodbye with its intro played backwards (the name flies from the sidebar to the middle, the letters leave, the L stays with "Updating to 0.1.1"), then the new version starts. On Windows the installer runs at that restart without a window of its own (a per user install, no admin prompt) and starts LocalCode again by itself. Later on a downloaded Windows update hides it until the next start and lets go of the download, so Update downloads it again. On macOS and Linux the update is put in place before the restart, so the open window keeps working until then; installing the `.deb` asks for your password.
- **After the update** the first start says so: the intro shows "Updated to 0.1.1" under the name, then a card "What's new" lists the changes once (Escape, a click beside it or Continue closes it). With animations off, the card comes without the intro.
- **Settings > Desktop** says whether LocalCode is up to date and has "Check for updates", which also works with the automatic check off. An automatic check that cannot reach GitHub stays silent and tries again at the next start; "Check for updates" says what went wrong.

**Preview.** To see the whole update without one, start a build with `LOCALCODE_DEMO_UPDATE=1` (or `fail` for a first download that stops half way). It pretends the next version with sample notes, a download of about four seconds, the farewell, a real restart and the "Updated" moment. Nothing is downloaded, installed or recorded: the preview keeps its own webview data in the temp folder and leaves the window place of the installed app alone. Without the variable it is never on.

## Privacy and resources

Your code only goes to your model server. The app and its agent connect to:

- your model server, which is local unless you point it elsewhere;
- GitHub, at most once every 6 hours, to look for a newer LocalCode release when the update check is on in Settings, and to download it when you click Update;
- the download of a missing language server the first time one is needed, when "install language servers" is on;
- web pages, when you ask the agent to look something up;
- your own transcription server, with the audio of a dictation, when you set one (Settings, Integrations, Voice).

There is no account, and no API key unless your own OpenAI compatible server asks for one. The fonts and icons are bundled, so the window itself makes no requests.

On Windows 11 with the release build, 30 seconds after one chat turn, the app, its WebView2 processes and the agent together use about 150 MB of private memory: 146 to 152 MB over five runs before the current visual design, and 151 to 156 MB with it (measured with a debugging port attached, which adds a little). In the first of those measurements the working set, which also counts memory shared with other processes, was about 420 MB, and about 121 MB with the window minimized. [Memory in detail](#memory-in-detail) has the breakdown.

## Development

```
npm install
npm run tauri dev
```

This needs Node, Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. `npm run build` type-checks and builds the frontend, and `npm test` runs the tests (Vitest).

### LocalCode Setup

The Windows setup lives in `installer/`: its window in `installer/src` (Preact, with the app's tokens, fonts and motion from `src/styles`) and a small Tauri program in `installer/src-tauri`.

```
npm run setup:build                                   # the preview only (--demo)
LOCALCODE_SETUP_PAYLOAD=path/to/LocalCode_<version>_x64-setup.exe npm run setup:build
installer/src-tauri/target/release/localcode-setup.exe --demo
npm run setup:dev                                     # the window in a browser at localhost:1421, as the preview (?demo=update)
```

The build refuses a payload that is not the NSIS setup of the version in `package.json`. The release workflow builds it on Windows from the NSIS setup it has just made and uploads it as `LocalCode-Desktop-Setup-<version>.exe`. The macOS disk image's background comes from `node scripts/dmg-background.mjs` (`src-tauri/dmg/background.png` and `@2x`).

### In a normal browser

`scripts/dev-bridge.mjs` stands in for the Tauri shell, so the UI also runs in a browser at http://localhost:1420. It starts the agent with `node $LOCALCODE_AGENT_JS acp` in your home folder, so give it an absolute path:

```
LOCALCODE_AGENT_JS=/path/to/LocalCode/dist/localcode.js npm run bridge
npm run dev
```

The bridge also runs the terminal panel's shells (`scripts/dev-bridge-term.mjs`), but on plain pipes with a simple line editor in front, since Node has no pseudo terminal: commands and their output work, full-screen programs do not. The app uses a real one.

### Mock agent

`scripts/mock-agent.mjs` is a scripted stand-in for the agent, for development only, with no model server needed. A short prompt such as `hi` gets a one-line reply. A longer one streams thinking, a read, a search, an edit that asks for permission, a test run and a Markdown answer. Prompts containing `long run`, `long history`, `tokens`, `offline` or `missing model` show longer runs, a 2000-message chat, a cut-off answer and the two connection errors. Chats live in memory until the bridge restarts.

```
LOCALCODE_AGENT_JS=$PWD/scripts/mock-agent.mjs npm run bridge
```

### Which agent the app starts

1. `LOCALCODE_AGENT_JS`, run with `node` from `PATH`. This is for working on the CLI.
2. The agent bundled in the app's resources.
3. A global npm install of `localcode-agent`. Only a build without a bundle gets this far: a debug build, or a release built with `LOCALCODE_ALLOW_NO_AGENT=1`.

The app compares the agent's version with the bundled `VERSION` it was built with. When both are release versions and they differ (usually because of `LOCALCODE_AGENT_JS`), the agent keeps running and the app shows a quiet notice in the banner area and in Settings > Desktop, once for each pair of versions. An agent from before the desktop app has no `acp` mode and exits at once; the app then says that this LocalCode is too old.

### Bundling the agent

The installed app brings its own Node and the LocalCode agent it was built with, so it runs on a machine without Node and never picks up an older global `localcode-agent`. Fill `src-tauri/resources/agent/` before building the installer:

```
node scripts/bundle-agent.mjs
npm run tauri build
```

The installers land in `src-tauri/target/release/bundle/` (on Windows NSIS `.exe` and `.msi`). A release build fails when `src-tauri/resources/agent/VERSION` is missing, so an installer never ships without its agent by accident. Set `LOCALCODE_ALLOW_NO_AGENT=1` to build one anyway.

<details>
<summary><b>What the bundle script does</b></summary>

`scripts/agent-version.json` pins what goes into the bundle:

- `node`: the Node version (the 24 LTS line).
- `nodeSha256`: the SHA256 of Node's archive for each platform (`win-x64`, `darwin-arm64`, `darwin-x64`, `linux-x64`). Copy them from the release's `SHASUMS256.txt` on nodejs.org when you change the Node version. A target without a pin fails.
- `cli`: the git ref of [LocalCode-AI/LocalCode](https://github.com/LocalCode-AI/LocalCode) to build, `main` for now. The script resolves the ref to a commit, builds that commit and writes it to `COMMIT` in the bundle. For a release, pin a tag or a commit SHA, so that two builds of the same app commit get the same agent.

The script:

- fetches the pinned ref into `~/.cache/localcode-desktop/cli`, checks out the resolved commit, and runs `npm ci` and `npm run build`. Git runs with hooks turned off and without the `file://` transport.
- installs the CLI's production dependencies (`npm ci --omit=dev --omit=optional`) in a staging folder of its own, again whenever the CLI's `package.json` or `package-lock.json` changes. The only optional dependency is a native addon of the Discord presence, which needs a compiler and which the agent does without.
- downloads Node from nodejs.org and checks the archive against the pinned SHA256; a mismatch fails the build, and the release's `SHASUMS256.txt` has to list the same digest. Only the `node` binary and its license are kept.
- writes `node` (or `node.exe`), `localcode.js` with its chunks, `node_modules/`, `package.json`, `VERSION` and `COMMIT` to `src-tauri/resources/agent/`, and prints the version and the commit.
- starts the bundled agent with `acp` when the target is this machine, and checks that it answers `initialize` and `_localcode/info` with its version.

Downloads and the clone are cached under `~/.cache/localcode-desktop/`, so a second run needs no network for Node. The folder is rebuilt from scratch on every run, and a failed run keeps the old one. In CI, cache only `~/.cache/localcode-desktop/node/` (the archives are checked against the pins on every run). Do not cache `cli/` and `deps/`: the script trusts what it finds there.

Options:

- `--src <path>` (or `LOCALCODE_SRC`) builds a local CLI checkout instead of the pinned ref, for example one with changes that are not pushed yet. A checkout that already has `node_modules` only gets `npm run build`. `COMMIT` then names the checkout's commit, with `-dirty` when its source has changes. What a build leaves behind (`dist/`, `node_modules/`, `coverage/`, `*.tsbuildinfo`) does not count, so CI's fresh checkout never shows `-dirty`.
- `--target <rust-triple>` picks the platform, by default this machine: `x86_64-pc-windows-msvc`, `x86_64-apple-darwin`, `aarch64-apple-darwin`, `universal-apple-darwin` or `x86_64-unknown-linux-gnu`. `aarch64-pc-windows-msvc` and `aarch64-unknown-linux-gnu` work once their archives are pinned in `nodeSha256`. Node has no universal macOS binary, so `universal-apple-darwin` downloads both and joins them with `lipo`, which only runs on macOS.

macOS: the bundled `node` is executable in the bundle. When the app gets signed, sign it too with `codesign --force --options runtime`, because notarization checks every binary inside the app.

</details>

### Memory in detail

<details>
<summary><b>How the memory was measured and trimmed</b></summary>

Measured on 2026-11-30 on Windows 11 with the release build, 30 seconds after one chat turn, with the window idle and focused. WebView2 remote debugging was attached to drive the chat turn; it adds a little to the browser process, the same before and after. The totals add up the app process, all its `msedgewebview2.exe` child processes and the `node` agent with its `conhost.exe`. Private bytes is memory owned only by the process, and the number the 150 MB budget counts. Working set is the memory in RAM, including pages shared with other processes.

Before:

| Part | Working set | Private bytes |
| --- | --- | --- |
| LocalCode app | 28 to 35 MB | 6 MB |
| WebView2 (6 processes) | 366 to 380 MB | 151 to 161 MB |
| Node agent | 73 to 76 MB | 82 to 84 MB |
| Total | 475 to 491 MB | 241 to 251 MB |

What each measure saved (private bytes):

- The agent no longer loads the terminal UI in `localcode acp` mode: Ink, React and the TUI load through `import()` only when the terminal UI starts. About 22 MB (agent 82 MB down to 60 MB).
- The agent runs its libuv thread pool with 2 threads instead of 4 on Windows, where every pool thread commits an 8 MB stack. About 16 MB (agent 60 MB down to 44 MB). Shell commands the agent runs still get the default pool size.
- WebView2 runs with `--disable-gpu`, so pages are drawn in software. About 45 MB (WebView2 152 MB down to 106 MB). On the test machine, a fast desktop with a 180 Hz display, a long streamed answer still scrolled at the full frame rate. Slower machines and 4K screens were not tested.
- `--in-process-gpu` together with `--disable-gpu` runs the compositor inside the browser process, which removes one process and saved another 9 to 12 MB. On its own, with the hardware GPU, the same flag added about 10 MB.
- When the window is minimized or hidden, the app sets the WebView2 memory target to low, and back to normal when the window is restored, shown or focused. The WebView2 working set then drops from about 320 MB to about 20 MB, but private bytes only by about 3 MB.
- `--renderer-process-limit=1`, `--disable-extensions`, `--disable-background-networking`, `--disable-component-update` and `--no-pings` changed nothing beyond the measuring noise of about 5 MB, so they are not used. `--max-old-space-size` on the agent saved about 1.5 MB, because its JavaScript heap is only about 11 MB, so it is not used either.

After:

| Part | Working set | Private bytes |
| --- | --- | --- |
| LocalCode app | 27 MB | 5 MB |
| WebView2 (5 processes) | 318 to 320 MB | 94 to 100 MB |
| Node agent | 67 MB | 45 to 46 MB |
| Total | 420 to 422 MB | 146 to 152 MB, typically 148 MB |
| Total, window minimized | about 121 MB | about 145 MB |

Most of what is left is a floor. WebView2 needs a browser process (about 34 MB), a renderer for the page (about 32 MB), a network service (about 12 MB), a storage service (about 7 MB) and a crash handler (about 4 MB). A Node process with nothing loaded takes about 18 MB, and the agent's code and state add about 27 MB. A single libuv thread would save another 8 MB, but file reads, DNS lookups and compression would then wait for each other.

The current visual design (type, motion and the chat switch) came later. Measured the same way, with four chat switches added, the total is 151 to 156 MB. The extra few MB sit in the page's renderer and are mostly caches the engine gives back under memory pressure; no single effect owns them.

The WebView2 flags are set in `src-tauri/src/display.rs` when the main window is built. Setting our own flags replaces Tauri's defaults, so the app repeats them: `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`, copied from Tauri 2.12. Check them again when Tauri is updated.

The numbers above are for software rendering. Since all of it ran on the CPU, animations could stutter on slower computers and high-DPI screens, so the app now starts with **Smooth animations** on (Settings > Desktop > Display): the graphics card moves and fades the finished layers, while text and surfaces are still drawn by the CPU (`--disable-gpu-rasterization`). That adds a GPU process and costs about 95 MB more private memory (about 212 MB instead of 115 MB for the app and WebView2, without the agent). With the setting off, the app draws everything in software as before, and the reveals and the chat switch run without blur, which the CPU would otherwise draw every frame. The choice applies at the next start; Settings offers "Restart now". The environment variable `LOCALCODE_GPU` overrides the setting: `1` keeps only Tauri's default flags (everything on the graphics card, about 233 MB), `0` forces software rendering. Typing with an IME (for example Japanese or Chinese input) has not been tested with software rendering.

</details>

## Releases and updates

`.github/workflows/release.yml` builds the installers for Windows, macOS and Linux on every push to `main` and publishes them on the Releases page. Pushes that only change `docs/` or Markdown files are skipped.

The version in `package.json` (which `src-tauri/tauri.conf.json` reads) decides what a push publishes:

- **The version went up** (no tag `v<version>` yet): the workflow publishes `LocalCode Desktop v<version>` and tags the commit. This is the "latest" release, the one an updater is pointed at. A released version never changes again.
- **The version is unchanged** (the tag exists): the workflow replaces the prerelease `main` (tag `main-latest`, moved to the new commit) with this build. Every push gives installers, named with the current version.

To publish a version, raise `version` in `package.json` and push to `main`. The release notes list the subject of every commit since the last `v*` tag, one line each, without merge commits, so write commit subjects for the people who read the notes. A `@name` in a subject notifies that GitHub user; put handles and code such as `@types/node` in backticks. Pin `cli` in `scripts/agent-version.json` to a tag or a commit before a release; the workflow warns when it is a branch.

Each versioned release also carries `latest.json` and the signed update packages (`*.sig` next to them), which the app's updater reads from `https://github.com/LocalCode-AI/LocalCode-Client/releases/latest/download/latest.json` (set in `src-tauri/tauri.conf.json` under `plugins.updater`). The notes in `latest.json` are the same commit subjects, and the app shows them under "What's new". The `main` prerelease has no `latest.json` and no signed update packages, so installed apps are only offered versions, and every package signed as version X is release X. Update packages are signed in CI with the secrets below; a local `npm run tauri build` makes the installers without them, and without update packages.

The update key is minisign, separate from code signing. Its public key is in `tauri.conf.json`, its private key only in the GitHub secrets and in the owner's backup. Run `npm run updater:keygen` to read how to replace it; a new key cuts every installed version off from updates, so do that only if the private key is lost or has leaked.

<details>
<summary><b>How the workflow runs</b></summary>

1. `prepare` reads the version, checks for the tag, resolves the pinned CLI ref to one commit, writes the release notes and creates the release as a draft. Drafts from an earlier failed run are deleted first.
2. `build` runs on `windows-latest` (`x86_64-pc-windows-msvc`), `macos-latest` (`universal-apple-darwin`) and `ubuntu-22.04` (`x86_64-unknown-linux-gnu`). Each checks out the CLI at that commit, runs `node scripts/bundle-agent.mjs --target <triple> --src <checkout>`, builds with `tauri-apps/tauri-action` and uploads into the draft. It then opens the `.deb`, the AppImage, the `.app` and the `.dmg` and checks that the bundled `node` is executable and runs, and on macOS that it holds both architectures and that the app is ad-hoc signed.
3. `publish` downloads what the builds uploaded and checks that every installer is there. For a versioned release it points every URL in `latest.json` at the release's own download links under `v<version>` (tauri-action writes API links), checks that each names a file of the release and uploads it again. It adds `SHA256SUMS.txt` and publishes the draft. Only then does the tag appear. For `main`, it first deletes the old prerelease and its tag. After a versioned release it fetches `latest.json` the way an installed app does and checks that every file in it downloads.

If a build fails, nothing is published: the draft stays until the next run removes it. Two pushes in a row run one after the other; if several pushes wait, only the newest runs. If `latest.json` comes out incomplete, use "Re-run all jobs", not "Re-run failed jobs". Re-running an older run never moves the `main` prerelease back to an older commit.

A run started by hand from the Actions tab is a dry run by default: it bundles the agent and builds the app on all three systems (`tauri build --no-bundle`), without installers and without touching releases. Use it to check a branch. Unticking "dry run" on `main` publishes like a push.

</details>

<details>
<summary><b>Setting up the repository once</b></summary>

The order for the very first release, from the CLI to the checks after the run, is in [RELEASING.md](RELEASING.md).

1. In Settings > Actions > General, allow GitHub Actions, and under "Workflow permissions" choose "Read and write permissions". Without that the workflow cannot create releases ("Resource not accessible by integration").
2. Leave "Release immutability" (Settings > General > Releases) off: it would stop the workflow from replacing the `main` prerelease.
3. Before the first release, add the secrets `TAURI_SIGNING_PRIVATE_KEY` (the content of the private key file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (Settings > Secrets and variables > Actions). They sign the update packages. Without them the installers are still built and the run shows a warning, but that release has no `latest.json` and installed apps are not offered it. Never commit the private key.

Code signing for macOS (Developer ID and notarization) and Windows is prepared as commented settings in the workflow.

</details>

## Star history

<a href="https://www.star-history.com/?repos=LocalCode-AI%2FLocalCode-Client&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=LocalCode-AI/LocalCode-Client&type=date&legend=top-left&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=LocalCode-AI/LocalCode-Client&type=date&legend=top-left" />
    <img alt="Star history of LocalCode Desktop" src="https://api.star-history.com/svg?repos=LocalCode-AI/LocalCode-Client&type=date&legend=top-left" />
  </picture>
</a>

## License

LocalCode Desktop is released under the [MIT License](LICENSE), like the [LocalCode CLI](https://github.com/LocalCode-AI/LocalCode) it bundles.

It also ships the Node.js runtime ([MIT License](https://github.com/nodejs/node/blob/main/LICENSE)) to run the agent, [xterm.js](https://github.com/xtermjs/xterm.js) for the terminal panel (MIT License), [portable-pty](https://github.com/wezterm/wezterm/tree/main/pty) from WezTerm for its shells (MIT License), and the Instrument Serif font ([SIL Open Font License 1.1](src/assets/fonts/OFL.txt)).
