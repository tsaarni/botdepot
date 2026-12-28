/** The Vite plugins that compile the web UI's code: for the app, exported documents, and the lab's pages. */
import stylex from "@stylexjs/unplugin";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import type { Plugin, PluginOption } from "vite";

/** StyleX, React, and icons as components. */
export function webPlugins(): PluginOption[] {
  return [
    stylexPlugin({
      useCSSLayers: true,
      runtimeInjection: false,
      unstable_moduleResolution: { type: "commonJS" },
    }),
    react(),
    Icons({ compiler: "jsx", jsx: "react", autoInstall: false, scale: 1 }),
  ];
}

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
