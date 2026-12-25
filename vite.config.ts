/** Vite config for the web UI: StyleX, React, Lucide icons, and the BotDepot server mounted on Vite's own. */
import stylex from "@stylexjs/unplugin";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import { defineConfig, type Plugin } from "vite";
import { botdepotPlugin } from "./src/server/http/plugin.ts";

/**
 * The StyleX plugin without its load of what each module imports, which can hang a cold start: the
 * load of a dependency waits until Vite has seen all modules, and Vite waits for the module that
 * StyleX is transforming. The plugin looks for `meta.stylex` in what it loads, which nothing sets,
 * and it skips the load when it cannot parse code, so the context it gets here has no `parse`.
 */
function stylexPlugin(options: Parameters<typeof stylex.vite>[0]): Plugin {
  const plugin = stylex.vite(options) as Plugin;
  const { transform } = plugin;
  if (typeof transform !== "function")
    throw new Error("The StyleX plugin has no transform function");
  return {
    ...plugin,
    transform(...args) {
      return transform.apply(Object.create(this, { parse: { value: undefined } }), args);
    },
  };
}

export default defineConfig({
  /** Browser tests give their server its own dependency cache, so it runs beside `pnpm dev`. */
  cacheDir: process.env.BOTDEPOT_VITE_CACHE_DIR,
  plugins: [
    stylexPlugin({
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
