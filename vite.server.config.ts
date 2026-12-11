/** Vite library build for the standalone production server (`dist/server.js`) with its `dist/guides/`, `dist/prompts/`, and diagram engine. */
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig, type Plugin } from "vite";
import { bundleDiagramEngine, DIAGRAM_ENGINE_FILE } from "./src/server/diagram-sandbox.ts";
import { PICTURE_PAINTS_FILE } from "./src/server/picture.ts";
import { loadThemes, picturePaints } from "./src/server/theme-values.ts";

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

/** Writes each theme's diagram paint beside `dist/server.js`, so the server never loads the theme file. */
function picturePaintsFile(): Plugin {
  return {
    name: "botdepot-picture-paints",
    async generateBundle() {
      const paints = picturePaints(await loadThemes("src/web/style/theme.stylex.ts"));
      this.emitFile({
        type: "asset",
        fileName: PICTURE_PAINTS_FILE,
        source: JSON.stringify(paints),
      });
    },
  };
}

/** Writes the diagram engine for the QuickJS sandbox beside `dist/server.js`. */
function diagramEngineFile(): Plugin {
  return {
    name: "botdepot-diagram-engine",
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: DIAGRAM_ENGINE_FILE,
        source: await bundleDiagramEngine(),
      });
    },
  };
}

export default defineConfig({
  plugins: [markdownDirs(["guides", "prompts"]), picturePaintsFile(), diagramEngineFile()],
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
