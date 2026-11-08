import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// The demo runs against TickLine's LIVE SOURCE (../src), not a stale dist build,
// so edits to the library hot-reload. klinecharts resolves from the demo's
// own node_modules (kept in sync with the library's pinned 9.8.12).
const src = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const page = (name: string) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; set DEMO_BASE=/TickLine/ for that build.
  base: process.env.DEMO_BASE ?? "/",
  resolve: {
    alias: {
      tickline: src,
    },
  },
  build: {
    rollupOptions: {
      // Multi-page build: single chart, grid and backtest viewer.
      input: {
        index: page("index"),
        grid: page("grid"),
        backtest: page("backtest"),
      },
    },
  },
  server: {
    port: 5173,
  },
});
