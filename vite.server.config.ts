/** Vite library build for the standalone production server (`dist/server.js`) with its `dist/guides/`, `dist/prompts/`, `dist/skills/`, `dist/animation-frame/`, and diagram paints. */
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig, type Plugin } from "vite";
import { PICTURE_PAINTS_FILE } from "./src/server/picture.ts";
import { loadThemes, picturePaints } from "./src/server/theme-values.ts";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Copies the agent guides, prompts and skills beside `dist/server.js`, where `guides.ts`, `prompts.ts` and `skills.ts` read them. */
function markdownDirs(dirs: string[]): Plugin {
  return {
    name: "botdepot-markdown-dirs",
    generateBundle() {
      for (const dir of dirs) {
        const names = readdirSync(`src/server/${dir}`, { recursive: true, encoding: "utf8" });
        for (const name of names.filter((n) => n.endsWith(".md"))) {
          this.emitFile({
            type: "asset",
            fileName: `${dir}/${name.replaceAll("\\", "/")}`,
            source: readFileSync(`src/server/${dir}/${name}`, "utf8"),
          });
        }
      }
    },
  };
}

/** Copies the page that runs animations beside `dist/server.js`, where `animation-frame.ts` reads it. */
function animationFrameFiles(): Plugin {
  return {
    name: "botdepot-animation-frame",
    generateBundle() {
      for (const name of readdirSync("src/server/animation-frame"))
        this.emitFile({
          type: "asset",
          fileName: `animation-frame/${name}`,
          source: readFileSync(`src/server/animation-frame/${name}`, "utf8"),
        });
    },
  };
}

/** Writes each theme's diagram paint beside `dist/server.js`, so the server never loads the theme file. */
function picturePaintsFile(): Plugin {
  return {
    name: "botdepot-picture-paints",
    async generateBundle() {
      const paints = picturePaints(await loadThemes("src/web/base/style/theme.stylex.ts"));
      this.emitFile({
        type: "asset",
        fileName: PICTURE_PAINTS_FILE,
        source: JSON.stringify(paints),
      });
    },
  };
}

export default defineConfig({
  plugins: [
    markdownDirs(["guides", "prompts", "skills"]),
    animationFrameFiles(),
    picturePaintsFile(),
  ],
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
