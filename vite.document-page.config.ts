/**
 * Vite build of the renderer for exported documents, in `dist/document-page/`: a Node module with
 * React bundled in, its stylesheet, and the scripts that pages can have. `document-export.ts` loads them, and runs this build itself in
 * dev and tests.
 */
import { builtinModules } from "node:module";
import stylex from "@stylexjs/unplugin";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import { build, defineConfig, type Plugin } from "vite";
import {
  behaviorFile,
  DOCUMENT_PAGE_CSS,
  DOCUMENT_PAGE_DIR,
  DOCUMENT_PAGE_MODULE,
} from "./src/server/documents/document-export.ts";
import { PAGE_BEHAVIORS } from "./src/shared/document-page.ts";

const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/**
 * Gives the stylesheet a fixed name, since StyleX adds a hash to it, and takes the web fonts out:
 * the export makes its own from their packages, with only the characters a document shows.
 */
function pageStylesheet(): Plugin {
  return {
    name: "botdepot-page-stylesheet",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const files = Object.values(bundle);
        const sheets = files.filter((file) => file.fileName.endsWith(".css"));
        const [sheet] = sheets;
        if (sheets.length !== 1 || sheet?.type !== "asset")
          this.error(`Expected one stylesheet, got ${sheets.length}.`);
        for (const { fileName } of [sheet, ...files.filter((f) => f.fileName.endsWith(".woff2"))])
          delete bundle[fileName];
        this.emitFile({
          type: "asset",
          fileName: `${DOCUMENT_PAGE_DIR}/${DOCUMENT_PAGE_CSS}`,
          source: String(sheet.source).replace(/@font-face\s*\{[^}]*\}/g, ""),
        });
      },
    },
  };
}

/** Adds each script of an exported page, as one classic script that needs no other file. */
function pageBehaviors(): Plugin {
  return {
    name: "botdepot-page-behaviors",
    async generateBundle() {
      await Promise.all(
        PAGE_BEHAVIORS.map(async (name) => {
          const result = await build({
            configFile: false,
            root: import.meta.dirname,
            logLevel: "warn",
            build: {
              write: false,
              modulePreload: false,
              rolldownOptions: {
                input: `src/web/document-page/behaviors/${name}.ts`,
                output: { format: "iife" },
                // They share modules with the app, and need only what they call from them.
                treeshake: { moduleSideEffects: (id) => id.includes("/behaviors/") },
              },
            },
          });
          const [chunk, ...rest] = "output" in result ? result.output : [];
          if (chunk?.type !== "chunk" || rest.length)
            this.error(`The script "${name}" is not one file.`);
          if (/<\/script|<!--/i.test(chunk.code))
            this.error(`The script "${name}" cannot stand inside HTML.`);
          this.emitFile({
            type: "asset",
            fileName: `${DOCUMENT_PAGE_DIR}/${behaviorFile(name)}`,
            source: chunk.code.trim(),
          });
        }),
      );
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    stylex.vite({
      useCSSLayers: true,
      runtimeInjection: false,
      unstable_moduleResolution: { type: "commonJS" },
    }),
    react(),
    Icons({ compiler: "jsx", jsx: "react", autoInstall: false, scale: 1 }),
    pageStylesheet(),
    pageBehaviors(),
  ],
  resolve: { conditions: ["node", "import", "module", "default"] },
  build: {
    outDir: "dist",
    assetsDir: DOCUMENT_PAGE_DIR,
    assetsInlineLimit: 0,
    emptyOutDir: false,
    modulePreload: false,
    target: "node22",
    rolldownOptions: {
      input: "src/web/document-page/document-page.tsx",
      preserveEntrySignatures: "strict",
      platform: "node",
      external: (id) => nodeBuiltins.has(id),
      output: { entryFileNames: `${DOCUMENT_PAGE_DIR}/${DOCUMENT_PAGE_MODULE}` },
    },
  },
});
