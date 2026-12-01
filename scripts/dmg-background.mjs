// Draws the macOS disk image's window background (src-tauri/dmg/background.png and @2x) in the
// app's look: the dark room, the ghost word, and a thread with knots from the app to Applications.
// The icon positions here match bundle.macOS.dmg in src-tauri/tauri.conf.json.
//
//   node scripts/dmg-background.mjs
//
// It renders with a local Chromium browser (Edge or Chrome; set CHROME to its path otherwise) and
// the bundled Instrument Serif, so nothing is fetched.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "src-tauri", "dmg");
const font = (name) => pathToFileURL(path.join(root, "src", "assets", "fonts", name)).href;

// The window and where Finder puts the two icons (their centres), as in tauri.conf.json.
export const DMG = { width: 660, height: 400, app: { x: 180, y: 180 }, applications: { x: 480, y: 180 } };

const browsers = [
  process.env.CHROME,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

function page() {
  const { width: W, height: H, app, applications: apps } = DMG;
  // The thread runs between the icons (128 px), clear of them by 22 px on each side.
  const from = app.x + 64 + 22, to = apps.x - 64 - 22, y = app.y;
  const knots = [from, from + (to - from) / 2].map((x) => `<rect x="${x - 3}" y="${y - 3}" width="7" height="7" fill="#5A606A"/>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "Instrument Serif"; src: url("${font("instrument-serif-regular-latin.woff2")}") format("woff2"); font-style: normal; }
    @font-face { font-family: "Instrument Serif"; src: url("${font("instrument-serif-italic-latin.woff2")}") format("woff2"); font-style: italic; }
    html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: #0D1015; }
    .ghost { position: absolute; left: 0; right: 0; top: 50%; width: max-content; margin: 0 auto; transform: translateY(-58%); text-align: center;
      font: 400 212px/1 "Instrument Serif", serif; letter-spacing: -.03em; color: rgb(236 237 239 / .035); white-space: nowrap; }
    .brand { position: absolute; left: 26px; top: 22px; display: flex; align-items: center; gap: 6px;
      font: 600 13px -apple-system, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif; letter-spacing: .01em; color: #A2A7B0; }
    .line { position: absolute; left: 0; right: 0; bottom: 46px; text-align: center;
      font: 400 26px/1 "Instrument Serif", serif; letter-spacing: -.01em; color: #ECEDEF; }
    .line em { font-style: italic; color: #A2A7B0; padding-right: .04em; }
    svg.thread { position: absolute; inset: 0; }
  </style></head><body>
    <div class="ghost">LocalCode</div>
    <div class="brand"><svg width="16" height="16" viewBox="0 0 22 22" fill="currentColor"><rect x="5" y="2" width="2" height="18"/><rect x="5" y="18" width="11" height="2"/></svg>LocalCode</div>
    <svg class="thread" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <line x1="${from}" y1="${y + 0.5}" x2="${to - 2}" y2="${y + 0.5}" stroke="#43474F" stroke-width="1"/>
      ${knots}
      <path d="M${to - 7} ${y - 5.5} L${to} ${y + 0.5} L${to - 7} ${y + 6.5}" fill="none" stroke="#7E848E" stroke-width="1.5" stroke-linecap="square"/>
    </svg>
    <div class="line">Drag LocalCode to <em>Applications</em></div>
  </body></html>`;
}

async function main() {
  const executablePath = browsers.find((p) => fs.existsSync(p));
  if (!executablePath) throw new Error("No Chromium browser found. Set CHROME to the path of Chrome or Edge.");
  fs.mkdirSync(out, { recursive: true });
  const html = path.join(out, ".background.html");
  fs.writeFileSync(html, page());
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--allow-file-access-from-files"] });
  try {
    for (const [scale, name] of [[1, "background.png"], [2, "background@2x.png"]]) {
      const tab = await browser.newPage();
      await tab.setViewport({ width: DMG.width, height: DMG.height, deviceScaleFactor: scale });
      await tab.goto(pathToFileURL(html).href, { waitUntil: "load" });
      // The ghost word fills 94 % of the width, like the app's (measured once the serif is in).
      await tab.evaluate(async () => {
        await document.fonts.ready;
        const g = document.querySelector(".ghost");
        g.style.fontSize = `${(212 * 0.94 * innerWidth) / g.scrollWidth}px`;
      });
      await tab.screenshot({ path: path.join(out, name), omitBackground: false });
      await tab.close();
      console.log(`wrote src-tauri/dmg/${name}`);
    }
  } finally {
    await browser.close();
    fs.rmSync(html, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
