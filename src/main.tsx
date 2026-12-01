import { render } from "preact";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/motion.css";
import "./styles/markdown.css";
import "./styles/app.css";
import "./styles/chat.css";
import "./styles/composer.css";
import "./styles/settings.css";
import "./styles/skills.css";
import "./styles/agents.css";
import { App } from "./App";
import { start } from "./state/app";
import { playIntro } from "./ui/Intro";
import { applyMotionPref, markPlatform } from "./ui/motion";
import { markChrome } from "./ui/TitleBar";

applyMotionPref();
markPlatform();
markChrome();
render(<App />, document.getElementById("app")!);
// Same task as the first render, so the intro is there before the first paint.
playIntro();
void start();
