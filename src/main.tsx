import { render } from "preact";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/motion.css";
import "./styles/markdown.css";
import "./styles/app.css";
import "./styles/chat.css";
import "./styles/composer.css";
import "./styles/settings.css";
import "./styles/themes.css";
import "./styles/skills.css";
import "./styles/agents.css";
import "./styles/branch.css";
import "./styles/jobs.css";
import "./styles/queue.css";
import "./styles/goal.css";
import "./styles/update.css";
import "./styles/tour.css";
import "./styles/split.css";
import "./styles/overview.css";
import "./styles/context.css";
import "./styles/subagent.css";
import "./styles/threads.css";
import "./styles/btw.css";
import "./styles/automations.css";
import "./styles/usage.css";
import "./styles/search.css";
import "./styles/voice.css";
import "./styles/terminal.css";
import "./styles/preview.css";
import "./styles/changes.css";
import "./styles/advent.css";
import "./styles/layout.css";
import { App } from "./App";
import { start } from "./state/app";
import { initQuickHost } from "./state/quick";
import { detectUpdated, justUpdated } from "./state/update";
import { playIntro } from "./ui/Intro";
import { applyMotionPref, markPlatform } from "./ui/motion";
import { applyTheme } from "./state/theme";
import { markChrome } from "./ui/TitleBar";

// Before the first paint, so the window never flashes in another theme.
applyTheme();
applyMotionPref();
markPlatform();
markChrome();
render(<App />, document.getElementById("app")!);
// Whether this is the first start of a new version ("Updated to", then "What's new"): set in the same
// task as the intro, so "What's new" waits for it.
detectUpdated();
// Same task as the first render, so the intro is there before the first paint. The first start of a
// new version says so under the name.
playIntro({ updatedTo: justUpdated.value?.version });
void start();
// The quick entry window asks here; its chat runs in this window (src/state/quick.ts).
initQuickHost();
