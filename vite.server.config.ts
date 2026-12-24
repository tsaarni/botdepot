/** Vite library build for the standalone production server (`dist/server.js`) and its animation thread, with its `dist/guides/`, `dist/skills/`, `dist/templates/`, `dist/animation-frame/`, and diagram paints. */
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { defineConfig, type Plugin } from "vite";
import { PICTURE_PAINTS_FILE } from "./src/server/documents/diagram-picture.ts";
import { loadThemes, picturePaints } from "./src/server/documents/theme-values.ts";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Copies the agent guides, prompts and skills beside `dist/server.js`, where `guides.ts`, `prompts.ts` and `skills.ts` read them. */
function markdownDirs(dirs: string[]): Plugin {
  return {
    name: "botdepot-markdown-dirs",
    generateBundle() {
      for (const dir of dirs) {
        const names = readdirSync(`src/server/prompts/${dir}`, {
          recursive: true,
          encoding: "utf8",
        });
        for (const name of names.filter((n) => /\.mdx?$/.test(n))) {
          this.emitFile({
            type: "asset",
            fileName: `${dir}/${name.replaceAll("\\", "/")}`,
            source: readFileSync(`src/server/prompts/${dir}/${name}`, "utf8"),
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
      for (const name of readdirSync("src/server/http/animation-frame"))
        this.emitFile({
          type: "asset",
          fileName: `animation-frame/${name}`,
          source: readFileSync(`src/server/http/animation-frame/${name}`, "utf8"),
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
    markdownDirs(["guides", "skills", "templates"]),
    animationFrameFiles(),
    picturePaintsFile(),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "node22",
    lib: {
      entry: {
        server: "src/server/commands.ts",
        // `animation-runner.ts` starts it as a thread.
        "animation-worker": "src/server/documents/animation-worker.ts",
      },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      // Beside the entries too, since shared modules find their files from where they are.
      output: { chunkFileNames: "[name].js" },
      external: (id) =>
        nodeBuiltins.has(id) ||
        (!id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0")),
    },
  },
});
