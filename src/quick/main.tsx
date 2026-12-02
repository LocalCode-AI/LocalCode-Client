import { render } from "preact";
import "../styles/tokens.css";
import "../styles/base.css";
import "../styles/motion.css";
import "../styles/markdown.css";
import "../styles/app.css";
import "../styles/settings.css";
import "../styles/quick.css";
import { customThemes, loadThemes } from "../state/customThemes";
import { applyTheme, initialTheme, theme } from "../state/theme";
import { applyMotionPref, markPlatform } from "../ui/motion";
import { tauriPort } from "./port";
import { QUICK_EVENTS } from "./protocol";
import { QuickEntry } from "./QuickEntry";

// The quick entry window's page (quick.html). Its look follows the main window's choices, read
// again each time it is shown, since it stays loaded while hidden.

function refreshLook(): void {
  customThemes.value = loadThemes();
  theme.value = initialTheme();
  applyTheme(theme.value);
  applyMotionPref();
}

// Before the first paint, so the window never flashes in another theme.
refreshLook();
markPlatform();
const port = tauriPort();
port.on(QUICK_EVENTS.shown, refreshLook);
render(<QuickEntry port={port} />, document.getElementById("app")!);
