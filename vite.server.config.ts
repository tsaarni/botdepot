/** Vite library build for the standalone production server (`dist/server.js`) with its `dist/guides/` and `dist/prompts/`. */
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig, type Plugin } from "vite";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Copies the agent guides and prompts beside `dist/server.js`, where `guides.ts` and `prompts.ts` read them. */
function markdownDirs(dirs: string[]): Plugin {
  return {
    name: "botdepot-markdown-dirs",
    generateBundle() {
      for (const dir of dirs) {
        for (const name of readdirSync(`src/server/${dir}`).filter((n) => n.endsWith(".md"))) {
          this.emitFile({
            type: "asset",
            fileName: `${dir}/${name}`,
            source: readFileSync(`src/server/${dir}/${name}`, "utf8"),
          });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [markdownDirs(["guides", "prompts"])],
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
