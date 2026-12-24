/**
 * Vite build of the renderer for exported documents, in `dist/document-page/`: a Node module with
 * React bundled in, and its stylesheet. `document-export.ts` loads them, and runs this build itself in
 * dev and tests.
 */
import { builtinModules } from "node:module";
import stylex from "@stylexjs/unplugin";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import { defineConfig, type Plugin } from "vite";
import {
  DOCUMENT_PAGE_CSS,
  DOCUMENT_PAGE_DIR,
  DOCUMENT_PAGE_MODULE,
} from "./src/server/documents/document-export.ts";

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
