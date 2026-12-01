import { render, type JSX } from "preact";
import { useLayoutEffect } from "preact/hooks";
import "../../src/styles/tokens.css";
import "../../src/styles/base.css";
import "../../src/styles/motion.css";
import "./setup.css";
import { version } from "../../package.json";
import { applyTheme } from "../../src/state/theme";
import { markPlatform, motionOff } from "../../src/ui/motion";
import { pickBackend, type Backend } from "./backend";
import type { Info } from "./flow";
import { Setup } from "./Setup";
import { playSetupIntro } from "./SetupIntro";

// The theme before the first paint: Winter in the holiday season, Dark the rest of the year (the
// setup has no stored choice of its own).
applyTheme();
markPlatform();

function Root({ backend, info }: { backend: Backend; info: Info }): JSX.Element {
  // Right after the first render, before the first paint: the intro covers the window from the start.
  useLayoutEffect(() => playSetupIntro(() => {}, () => {}), []);
  return <Setup backend={backend} info={info} intro={!motionOff()} />;
}

void pickBackend(version).then(({ backend, info }) => {
  render(<Root backend={backend} info={info} />, document.getElementById("app")!);
});
