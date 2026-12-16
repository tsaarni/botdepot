/** Vite build of the `botdepot` CLI as `dist/cli.js`, one ES module that imports only Node built-ins. */
import { builtinModules } from "node:module";
import { defineConfig } from "vite";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "node22",
    lib: {
      entry: "src/cli/index.ts",
      formats: ["es"],
      fileName: () => "cli.js",
    },
    rolldownOptions: {
      external: (id) => nodeBuiltins.has(id),
    },
  },
});
