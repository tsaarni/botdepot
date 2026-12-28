/** Vite config for the web UI: its plugins, and the BotDepot server mounted on Vite's own. */
import { defineConfig } from "vite";
import { botdepotPlugin } from "./src/server/http/plugin.ts";
import { webPlugins } from "./vite.web-plugins.ts";

export default defineConfig({
  /** Browser tests give their server its own dependency cache, so it runs beside `pnpm dev`. */
  cacheDir: process.env.BOTDEPOT_VITE_CACHE_DIR,
  plugins: [webPlugins(), botdepotPlugin()],
  // The botdepot plugin sets server.host, port, and https from `listen.address`.
});
