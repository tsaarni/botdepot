/** Loads the page renderer that `vite.document-page.config.ts` builds, with its stylesheet and scripts. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type DocumentPageRenderer,
  PAGE_BEHAVIORS,
  type PageBehavior,
} from "../../shared/document-page.ts";
import { type CssItem, parseCss } from "./page-css.ts";

/** Where the build puts the renderer, beside `dist/server.js`, and its files there. */
export const DOCUMENT_PAGE_DIR = "document-page";
export const DOCUMENT_PAGE_MODULE = "page.js";
export const DOCUMENT_PAGE_CSS = "page.css";
export const behaviorFile = (name: PageBehavior) => `${name}.js`;

/** A classic script, for the end of `<body>`, or for `<head>` when its name is `theme`. */
export interface PageScript {
  name: PageBehavior;
  code: string;
}

export interface Renderer extends DocumentPageRenderer {
  css: CssItem[];
  scripts: PageScript[];
}

const here = path.dirname(fileURLToPath(import.meta.url));

let renderer: Promise<Renderer> | undefined;

/**
 * The page renderer: the one beside the server, or else one built from `src/` on first use (dev
 * and tests), which takes a second and stays until the process ends. A failed load is retried on
 * the next call.
 */
export function documentRenderer(): Promise<Renderer> {
  renderer ??= loadRenderer().catch((err) => {
    renderer = undefined;
    throw err;
  });
  return renderer;
}

async function loadRenderer(): Promise<Renderer> {
  const built = path.join(here, DOCUMENT_PAGE_DIR);
  if (existsSync(path.join(built, DOCUMENT_PAGE_MODULE))) return readRenderer(built);
  const outDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-document-page-"));
  try {
    const { build } = await import("vite");
    await build({
      configFile: path.join(here, "../../../vite.document-page.config.ts"),
      logLevel: "warn",
      build: { outDir },
    });
    return await readRenderer(path.join(outDir, DOCUMENT_PAGE_DIR));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** Loads all of the renderer into memory, so `dir` may go away after. */
async function readRenderer(dir: string): Promise<Renderer> {
  const css = parseCss(readFileSync(path.join(dir, DOCUMENT_PAGE_CSS), "utf8"));
  const module: DocumentPageRenderer = await import(
    /* @vite-ignore */ pathToFileURL(path.join(dir, DOCUMENT_PAGE_MODULE)).href
  );
  const scripts = PAGE_BEHAVIORS.map((name) => ({
    name,
    code: readFileSync(path.join(dir, behaviorFile(name)), "utf8"),
  }));
  const { renderDocument, renderPage, rootAttributes, themeAttributes } = module;
  return { renderDocument, renderPage, rootAttributes, themeAttributes, css, scripts };
}
