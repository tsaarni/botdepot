/** Markdown documents as static HTML that shows without scripts: the parts of a page, and one file made of them. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ReadData } from "../../diagram-next/data.ts";
import type { MarkdownNode } from "../../protocol/ws-ui.ts";
import type { DocumentPageRenderer, RenderedDocument } from "../../shared/document-page.ts";
import { compileMarkdownFile, type MarkdownProblem } from "./markdown.ts";

/** Where the build puts the renderer, beside `dist/server.js`, and its files there. */
export const DOCUMENT_PAGE_DIR = "document-page";
export const DOCUMENT_PAGE_MODULE = "page.js";
export const DOCUMENT_PAGE_CSS = "page.css";

/** A font file of the page, for one range of characters. */
export interface PageFont {
  family: string;
  /** The file's name, which is how `face` refers to it. */
  file: string;
  data: Buffer;
  /** Its `@font-face` rule. */
  face: string;
}

/** A document as the parts of a page. */
export interface ExportedDocument extends RenderedDocument {
  /** The text of the first heading, or else the file name. */
  title: string;
  /** The stylesheet, without its `@font-face` rules. The same for every document. */
  css: string;
  /** Every font the stylesheet may use, whether or not this document does. */
  fonts: PageFont[];
  /** What does not show as written, with its line in the file. */
  problems: MarkdownProblem[];
}

type Renderer = DocumentPageRenderer & Pick<ExportedDocument, "css" | "fonts">;

const here = path.dirname(fileURLToPath(import.meta.url));

let renderer: Promise<Renderer> | undefined;

/**
 * The page renderer: the one beside the server, or else one built from `src/` on first use (dev
 * and tests), which takes a second and stays until the process ends. A failed load is retried on
 * the next call.
 */
function rendererOnce(): Promise<Renderer> {
  renderer ??= loadRenderer().catch((err) => {
    renderer = undefined;
    throw err;
  });
  return renderer;
}

async function loadRenderer(): Promise<Renderer> {
  const built = path.join(here, DOCUMENT_PAGE_DIR);
  if (existsSync(built)) return readRenderer(built);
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
  const fonts: PageFont[] = [];
  const css = readFileSync(path.join(dir, DOCUMENT_PAGE_CSS), "utf8").replace(
    /@font-face\s*\{[^}]*\}/g,
    (face) => {
      const family = /font-family:\s*["']?([^;"'}]+)/.exec(face)?.[1];
      const url = /url\(["']?([^"')]+)["']?\)/.exec(face)?.[1];
      if (!family || !url) throw new Error(`Unexpected font in the page's stylesheet: ${face}`);
      const file = path.basename(url);
      const data = readFileSync(path.join(dir, file));
      fonts.push({ family, file, data, face: face.replace(url, file) });
      return "";
    },
  );
  const module: DocumentPageRenderer = await import(
    /* @vite-ignore */ pathToFileURL(path.join(dir, DOCUMENT_PAGE_MODULE)).href
  );
  return { renderDocument: module.renderDocument, css, fonts };
}

/**
 * The document `text` of the file at `file` as the parts of a page. An `.mdx` file keeps its
 * components, whose charts read their data through `readData`; any other is plain Markdown.
 * Throws when a block cannot be rendered.
 */
export async function exportDocument(
  file: string,
  text: string,
  readData?: ReadData,
): Promise<ExportedDocument> {
  const format = path.extname(file).toLowerCase() === ".mdx" ? "mdx" : "md";
  const [{ renderDocument, css, fonts }, { blocks, problems }] = await Promise.all([
    rendererOnce(),
    compileMarkdownFile(text, format, readData),
  ]);
  const title = documentTitle(blocks.map((block) => block.tree)) ?? path.basename(file);
  return { ...renderDocument(file, blocks), title, css, fonts, problems };
}

/** One HTML file that needs no other: the styles and fonts are inside. */
export function singleHtmlFile(document: ExportedDocument): string {
  const { title, body, rootAttributes, css, fonts } = document;
  const faces = fonts.map(({ face, file, data }) =>
    face.replace(file, `data:font/woff2;base64,${data.toString("base64")}`),
  );
  const attributes = Object.entries({ lang: "en", ...rootAttributes })
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
  return `<!doctype html>
<html${attributes}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
<style>${faces.join("")}${css}</style>
</head>
<body>${body}</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** The text of the first heading, or undefined when there is none. */
function documentTitle(trees: MarkdownNode[]): string | undefined {
  for (const node of trees) {
    if (/^h[1-6]$/.test(node.tagName ?? "")) return plainText(node).trim() || undefined;
    const title = documentTitle(node.children ?? []);
    if (title) return title;
  }
  return undefined;
}

function plainText(node: MarkdownNode): string {
  return node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(plainText).join("");
}
