/** Vite config for the web UI: StyleX, React, Lucide icons, and the BotDepot server mounted on Vite's own. */
import stylex from "@stylexjs/unplugin";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import { defineConfig } from "vite";
import { botdepotPlugin } from "./src/server/http/plugin.ts";

export default defineConfig({
  /** Browser tests give their server its own dependency cache, so it runs beside `pnpm dev`. */
  cacheDir: process.env.BOTDEPOT_VITE_CACHE_DIR,
  plugins: [
    stylex.vite({
      useCSSLayers: true,
      runtimeInjection: false,
      unstable_moduleResolution: { type: "commonJS" },
    }),
    react(),
    Icons({ compiler: "jsx", jsx: "react", autoInstall: false, scale: 1 }),
    botdepotPlugin(),
  ],
  // The botdepot plugin sets server.host, port, and https from `listen.address`.
});
