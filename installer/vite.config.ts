import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { fileURLToPath } from "node:url";

// The setup's window (installer/src), built on its own: `npm run setup:build` from the repo root.
// It shares the app's tokens, fonts and a few pieces from ../src, so the server may read there.
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  plugins: [preact()],
  clearScreen: false,
  server: { port: 1421, strictPort: true, fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
});
