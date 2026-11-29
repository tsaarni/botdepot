/** Vite library build for the standalone production server (`dist/server.js`) and its `dist/guides/`. */
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig, type Plugin } from "vite";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

const guidesDir = "src/server/guides";

/** Copies the agent guides beside `dist/server.js`, where `src/server/guides.ts` reads them. */
function guideFiles(): Plugin {
  return {
    name: "botdepot-guides",
    generateBundle() {
      for (const name of readdirSync(guidesDir).filter((n) => n.endsWith(".md"))) {
        this.emitFile({
          type: "asset",
          fileName: `guides/${name}`,
          source: readFileSync(`${guidesDir}/${name}`, "utf8"),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [guideFiles()],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "node22",
    lib: {
      entry: "src/server/serve.ts",
      formats: ["es"],
      fileName: () => "server.js",
    },
    rolldownOptions: {
      external: (id) =>
        nodeBuiltins.has(id) ||
        (!id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0")),
    },
  },
});
