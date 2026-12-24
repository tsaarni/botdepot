/** Markdown documents as HTML that shows its text without scripts: the parts of a page, and one file made of them. */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MarkdownNode } from "../../protocol/ws-ui.ts";
import {
  type DocumentPageRenderer,
  PAGE_BEHAVIORS,
  type PageBehavior,
  type RenderedDocument,
} from "../../shared/document-page.ts";
import { splitFrontmatter } from "../base/frontmatter.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { dataReader } from "./chart-data.ts";
import { checkCompiled, type DocumentDiagnostic } from "./document-check.ts";
import { embedContent } from "./document-embeds.ts";
import { compileMarkdownFile } from "./markdown.ts";
import { colorCode } from "./page-code.ts";
import { type CssItem, formatCss, parseCss, usedCss } from "./page-css.ts";
import { fontUse, markupNames, type PageFont, subsetFonts } from "./page-fonts.ts";

/** Where the build puts the renderer, beside `dist/server.js`, and its files there. */
export const DOCUMENT_PAGE_DIR = "document-page";
export const DOCUMENT_PAGE_MODULE = "page.js";
export const DOCUMENT_PAGE_CSS = "page.css";
export const behaviorFile = (name: PageBehavior) => `${name}.js`;

/** A document as the parts of a page, which hold only what the document uses. */
export interface ExportedDocument extends Omit<RenderedDocument, "failed"> {
  title: string;
  /** The stylesheet, without `@font-face` rules. */
  css: string;
  fonts: PageFont[];
  /** The scripts for the parts it has that move; empty when it has none. */
  scripts: PageScript[];
  /** What the document check finds, and what else does not show as written, by line. */
  problems: DocumentDiagnostic[];
  /** The addresses of web images, which the page loads when it opens. */
  remote: string[];
}

/** A classic script that goes at the end of `<body>`. */
export interface PageScript {
  name: PageBehavior;
  code: string;
}

interface Renderer extends DocumentPageRenderer {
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
  return { renderDocument: module.renderDocument, css, scripts };
}

/**
 * The document `text` of the file at the absolute path `file` as the parts of a page. An `.mdx`
 * file keeps its components; any other is plain Markdown. Excerpts, images, and chart data are read
 * through `provider`, and one that is missing shows as such. A block that cannot be rendered shows
 * its source. `problems` has both. The title is `title`, else the frontmatter's, the first heading,
 * or the file name. Frontmatter itself does not show.
 */
export async function exportDocument(
  file: string,
  text: string,
  {
    title,
    sessionId,
    provider,
  }: {
    title?: string;
    /** The session whose artifacts charts can read. */
    sessionId: string;
    provider: SessionFileProvider;
  },
): Promise<ExportedDocument> {
  const frontmatter = documentFrontmatter(text);
  const format = path.extname(file).toLowerCase() === ".mdx" ? "mdx" : "md";
  const readData = dataReader({ sessionId, files: { provider, dir: path.dirname(file) } });
  const [{ renderDocument, css, scripts: allScripts }, compiled] = await Promise.all([
    documentRenderer(),
    compileMarkdownFile(frontmatter.rest, format, readData),
  ]);
  const { blocks, lines } = compiled;
  // Before anything is embedded, which replaces what the check looks at.
  const checked = await checkCompiled(provider, file, compiled);
  const embedded = await embedContent(blocks, file, { sessionId, provider });
  const { failed, rootAttributes, ...rendered } = renderDocument(file, blocks);
  const code = colorCode(trimShadowStyles(rendered.body));
  const { body } = code;
  const names = markupNames(`<html class="${rootAttributes.class ?? ""}"><body>${body}`);
  const behaviors = new Set(
    [...body.matchAll(/ data-behavior="([^"]*)"/g)].flatMap(([, name = ""]) => name.split(" ")),
  );
  const scripts = allScripts.filter(({ name }) => behaviors.has(name));
  // A script can use a variable that no rule does.
  const users = [body, ...scripts.map((script) => script.code)].join("");
  const used = usedCss([...css, ...parseCss(code.css)], names, users);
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
    scripts,
    problems: [
      ...checked,
      ...embedded.problems,
      ...failed.map(
        ({ block, message }): DocumentDiagnostic => ({
          severity: "error",
          code: "BLOCK_NOT_SHOWN",
          message: `This block shows as its source, since it could not be rendered: ${message}`,
          line: lines[block] ?? 1,
        }),
      ),
    ].sort((a, b) => a.line - b.line),
    remote: embedded.remote,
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
  /** Without its images and data. */
  body: number;
  /** What its scripts know of the diagrams, such as the values of a chart. */
  data: number;
  images: number;
  styles: number;
  /** By file, in the order of the page's fonts. */
  fonts: { family: string; bytes: number }[];
  scripts: { name: string; bytes: number }[];
  total: number;
}

/**
 * One HTML file that needs no other, with the styles, fonts, and scripts inside, and its size. Its
 * policy lets the browser run only these scripts, and load images from the web only when `remote`
 * names some.
 */
export function singleHtmlFile(document: ExportedDocument): { html: string; sizes: PageSizes } {
  const { title, body, rootAttributes, css, fonts, scripts, remote } = document;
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
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(contentPolicy(scripts, remote))}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
<style>${faces.join("")}${css}</style>
</head>
<body>${body}${scripts.map(({ code }) => `<script>${code}</script>`).join("")}</body>
</html>
`;
  const images = [...body.matchAll(/ src="(data:[^"]*)"/g)].reduce(
    (sum, [, data = ""]) => sum + data.length,
    0,
  );
  const data = [...body.matchAll(/<script type="application\/json">.*?<\/script>/gs)].reduce(
    (sum, [block]) => sum + Buffer.byteLength(block),
    0,
  );
  return {
    html,
    sizes: {
      body: Buffer.byteLength(body) - images - data,
      data,
      images,
      styles: Buffer.byteLength(css),
      fonts: fonts.map(({ family }, i) => ({ family, bytes: Buffer.byteLength(faces[i] ?? "") })),
      scripts: scripts.map(({ name, code }) => ({ name, bytes: Buffer.byteLength(code) })),
      total: Buffer.byteLength(html),
    },
  };
}

function contentPolicy(scripts: readonly PageScript[], remote: readonly string[]): string {
  // Not by host, since an image may redirect to another one. `http:` allows HTTPS too, and `//host`
  // takes the scheme of the page.
  const web = remote.every((url) => /^https:/i.test(url)) ? "https:" : "http:";
  const hashes = scripts.map(
    ({ code }) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
  );
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "font-src data:",
    `img-src data:${remote.length ? ` ${web}` : ""}`,
    ...(hashes.length ? [`script-src ${hashes.join(" ")}`] : []),
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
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
