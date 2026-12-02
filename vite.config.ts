import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";
import { loadAgentVersionEnv } from "./scripts/bundle-agent.mjs";

// The agent version this build bundles, which the app compares with the running agent.
loadAgentVersionEnv();

export default defineConfig({
  plugins: [preact()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: {
    target: "es2022",
    // The app, and the quick entry window's own small page (src-tauri/src/quick.rs).
    rollupOptions: { input: { main: "index.html", quick: "quick.html" } },
  },
  test: {
    // .mjs for tests that need Node's own modules: the project has no Node types for tsc.
    include: ["test/**/*.test.ts", "test/**/*.test.mjs", "src/**/*.test.ts", "src/**/*.test.tsx", "installer/src/**/*.test.ts", "installer/src/**/*.test.tsx"],
    passWithNoTests: true,
    // motion.test.ts reads the stylesheets as text.
    css: { include: [/src[\\/]styles[\\/].*\.css/, /installer[\\/]src[\\/].*\.css/] },
  },
});
