/** Markdown documents as static HTML that shows without scripts: the parts of a page, and one file made of them. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ReadData } from "../../diagram-next/data.ts";
import type { MarkdownNode } from "../../protocol/ws-ui.ts";
import type { DocumentPageRenderer, RenderedDocument } from "../../shared/document-page.ts";
import { splitFrontmatter } from "../base/frontmatter.ts";
import { compileMarkdownFile, type MarkdownProblem } from "./markdown.ts";
import { type CssItem, formatCss, parseCss, usedCss } from "./page-css.ts";
import { fontUse, markupNames, type PageFont, subsetFonts } from "./page-fonts.ts";

/** Where the build puts the renderer, beside `dist/server.js`, and its files there. */
export const DOCUMENT_PAGE_DIR = "document-page";
export const DOCUMENT_PAGE_MODULE = "page.js";
export const DOCUMENT_PAGE_CSS = "page.css";

/** Something in a document that does not show as written, on `line` of the file. */
export interface ExportProblem extends Omit<MarkdownProblem, "code"> {
  code: MarkdownProblem["code"] | "BLOCK_NOT_SHOWN";
}

/** A document as the parts of a page, which hold only what the document uses. */
export interface ExportedDocument extends Omit<RenderedDocument, "failed"> {
  title: string;
  /** The stylesheet, without `@font-face` rules. */
  css: string;
  fonts: PageFont[];
  problems: ExportProblem[];
}

interface Renderer extends DocumentPageRenderer {
  css: CssItem[];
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
  return { renderDocument: module.renderDocument, css };
}

/**
 * The document `text` of the file at `file` as the parts of a page. An `.mdx` file keeps its
 * components, whose charts read their data through `readData`; any other is plain Markdown. A block
 * that cannot be rendered shows its source and is reported in `problems`. The title is `title`, else
 * the frontmatter's, the first heading, or the file name. Frontmatter itself does not show.
 */
export async function exportDocument(
  file: string,
  text: string,
  { title, readData }: { title?: string; readData?: ReadData } = {},
): Promise<ExportedDocument> {
  const frontmatter = documentFrontmatter(text);
  const format = path.extname(file).toLowerCase() === ".mdx" ? "mdx" : "md";
  const [{ renderDocument, css }, { blocks, lines, problems }] = await Promise.all([
    documentRenderer(),
    compileMarkdownFile(frontmatter.rest, format, readData),
  ]);
  const { failed, rootAttributes, ...rendered } = renderDocument(file, blocks);
  const body = trimShadowStyles(rendered.body);
  const names = markupNames(`<html class="${rootAttributes.class ?? ""}"><body>${body}`);
  const used = usedCss(css, names, body);
  return {
    body,
    rootAttributes,
    title:
      title?.trim() ||
      frontmatter.title ||
      documentTitle(blocks.map((block) => block.tree)) ||
      path.basename(file),
    css: formatCss(used),
    fonts: await subsetFonts(fontUse(body, rootAttributes.class ?? "", used)),
    problems: [
      ...problems,
      ...failed.map(
        ({ block, message }): ExportProblem => ({
          severity: "error",
          code: "BLOCK_NOT_SHOWN",
          message: `This block shows as its source, since it could not be rendered: ${message}`,
          line: lines[block] ?? 1,
        }),
      ),
    ].sort((a, b) => a.line - b.line),
  };
}

/** The title in a document's frontmatter, and its text with blank lines instead, so lines keep their numbers. */
function documentFrontmatter(text: string): { title?: string; rest: string } {
  const frontmatter = splitFrontmatter(text);
  // Without fields it is text between two thematic breaks.
  if (!frontmatter?.fields.size) return { rest: text };
  const { fields, length } = frontmatter;
  return {
    title: fields.get("title"),
    rest: text.slice(0, length).replace(/[^\n]/g, "") + text.slice(length),
  };
}

/** Each diagram's shadow root with only the style rules it uses: styles outside do not reach in. */
function trimShadowStyles(body: string): string {
  return body.replace(
    /(<template shadowrootmode="open">)(.*?)(<\/template>)/gs,
    (_, open: string, shadow: string, close: string) => {
      const markup = shadow.replace(/<style>.*?<\/style>/gs, "");
      const names = markupNames(markup);
      const trimmed = shadow.replace(
        /(<style>)(.*?)(<\/style>)/gs,
        (_style, start: string, css: string, end: string) =>
          `${start}${formatCss(usedCss(parseCss(css), names, markup))}${end}`,
      );
      return open + trimmed + close;
    },
  );
}

/** How many bytes each part takes in a file, fonts in base64. `total` counts the rest too. */
export interface PageSizes {
  body: number;
  styles: number;
  /** By file, in the order of the page's fonts. */
  fonts: { family: string; bytes: number }[];
  total: number;
}

/** One HTML file that needs no other, with the styles and fonts inside, and its size. */
export function singleHtmlFile(document: ExportedDocument): { html: string; sizes: PageSizes } {
  const { title, body, rootAttributes, css, fonts } = document;
  const faces = fonts.map(({ face, file, data }) =>
    face.replace(file, `data:font/woff2;base64,${data.toString("base64")}`),
  );
  const attributes = Object.entries({ lang: "en", ...rootAttributes })
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
  const html = `<!doctype html>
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
  return {
    html,
    sizes: {
      body: Buffer.byteLength(body),
      styles: Buffer.byteLength(css),
      fonts: fonts.map(({ family }, i) => ({ family, bytes: Buffer.byteLength(faces[i] ?? "") })),
      total: Buffer.byteLength(html),
    },
  };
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
