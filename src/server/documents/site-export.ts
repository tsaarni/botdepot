/** Markdown documents as the pages of a site: compiled, linked to each other, and with only the styles, fonts, and scripts they use. */
import path from "node:path";
import { type DocumentAnchors, matchAnchor } from "../../document/anchors.ts";
import type { ArtifactDiagnostic, MarkdownNode } from "../../protocol/ws-ui.ts";
import type { PageArticle, SiteMenu } from "../../shared/document-page.ts";
import type { FileTarget } from "../../shared/file-links.ts";
import { splitFrontmatter } from "../base/frontmatter.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { dataReader } from "./chart-data.ts";
import { checkCompiled, type DocumentDiagnostic, documentAnchors } from "./document-check.ts";
import { embedContent, type FileLink, type PageContext } from "./document-embeds.ts";
import { type CompiledFile, compileMarkdownFile } from "./markdown.ts";
import { colorCode } from "./page-code.ts";
import { formatCss, parseCss, usedCss } from "./page-css.ts";
import { fontUse, markupNames, type PageFont, subsetFonts } from "./page-fonts.ts";
import { documentRenderer, type PageScript } from "./page-renderer.ts";
import { indexRank, type SitePlan } from "./site-plan.ts";
import { type SourceLinks, sourceLinks } from "./source-links.ts";

/** How the output lays out the documents, which it names by their paths from the root of the site. */
export interface SiteLayout {
  /** Whether all documents share one page. */
  together: boolean;
  /** Goes before each id in a document, and is the document's own id without the `--` at its end. */
  idPrefix: (document: string) => string;
  /** The address of the document `to`, or of `anchor` in it, on the page of `from`. */
  pageHref: (from: string, to: string, anchor?: string) => string;
  /** Adds an image to the output, and returns its address on the page of `from`. */
  imageSrc: (from: string, image: Parameters<PageContext["imageSrc"]>[0]) => string;
}

/** An HTML page: what is inside `<body>`, and what its `<head>` needs. */
export interface SitePage {
  /** The document it shows, the first one of several. */
  document: string;
  title: string;
  body: string;
  /** Names of the scripts for the parts it has that move. */
  scripts: PageScript["name"][];
  /** The addresses of web images, which it loads when it opens. */
  remote: string[];
}

export interface ExportedSite {
  title: string;
  pages: SitePage[];
  /** Attributes of `<html>` on every page. */
  rootAttributes: Record<string, string>;
  /** The stylesheet of all pages, without `@font-face` rules. */
  css: string;
  fonts: PageFont[];
  /** The scripts that any page uses. */
  scripts: PageScript[];
  /** What is wrong with the site as a whole. */
  problems: ArtifactDiagnostic[];
  /** What the document check finds, and what else does not show as written, by document. */
  documents: { document: string; problems: DocumentDiagnostic[] }[];
}

interface Source {
  document: string;
  /** Its absolute path. */
  file: string;
  title: string;
  compiled: CompiledFile;
  anchors: DocumentAnchors;
}

/**
 * The documents of `plan` as pages for `layout`. An `.mdx` file keeps its components; any other is
 * plain Markdown. Excerpts, images, and chart data are read through `provider`, and one that is
 * missing shows as such. A block that cannot be rendered shows its source. The problems have both.
 * A document's title is its frontmatter's, else its first heading, or the file name; frontmatter
 * itself does not show. `title` names the site, or the document when there is only one. Throws
 * when a document cannot be read.
 */
export async function exportSite(
  plan: SitePlan,
  layout: SiteLayout,
  {
    title,
    sessionId,
    provider,
  }: {
    title?: string;
    /** The session whose artifacts charts can read. */
    sessionId?: string;
    provider: SessionFileProvider;
  },
): Promise<ExportedSite> {
  const problems = [...plan.problems];
  const renderer = await documentRenderer();
  const sources: Source[] = [];
  for (const { documents } of plan.sections)
    for (const document of documents)
      sources.push(await readSource(provider, plan.root, document, sessionId));
  const [first] = sources;
  if (!first) throw new Error("There is no document to export.");
  const alone = sources.length === 1;
  const siteTitle = title?.trim() || plan.title;
  if (alone && title?.trim()) first.title = title.trim();

  let source: SourceLinks | undefined;
  if (plan.repository) {
    try {
      source = await sourceLinks(provider, plan.repository, first.file);
    } catch (err) {
      problems.push({
        severity: "warning",
        code: "REPOSITORY",
        message: `Links to source files are plain text, since git does not answer: ${messageOf(err)}`,
      });
    }
  }
  const fileHref = pageLinks(provider, sources, layout, source);

  const documents: ExportedSite["documents"] = [];
  const remote = new Map<Source, string[]>();
  const rendered: string[] = [];
  for (const from of sources) {
    const { document, file, compiled } = from;
    // Before anything is embedded, which replaces what the check looks at.
    const checked = await checkCompiled(provider, file, compiled);
    const embedded = await embedContent(compiled.blocks, file, {
      sessionId,
      provider,
      anchorHref: (anchor) => layout.pageHref(document, document, anchor),
      fileHref: (target) => fileHref(from, target),
      imageSrc: (image) => layout.imageSrc(document, image),
    });
    const { html, failed } = renderer.renderDocument(
      file,
      compiled.blocks,
      layout.idPrefix(document),
    );
    rendered.push(trimShadowStyles(html));
    remote.set(from, embedded.remote);
    documents.push({
      document,
      problems: [
        ...checked,
        ...embedded.problems,
        ...failed.map(
          ({ block, message }): DocumentDiagnostic => ({
            severity: "error",
            code: "BLOCK_NOT_SHOWN",
            message: `This block shows as its source, since it could not be rendered: ${message}`,
            line: compiled.lines[block] ?? 1,
          }),
        ),
      ].sort((a, b) => a.line - b.line),
    });
  }

  const code = colorCode(rendered);
  const windowTitle = (page: Source) =>
    alone || !siteTitle || siteTitle === page.title ? page.title : `${page.title} · ${siteTitle}`;
  const article = (page: Source): PageArticle => {
    const at = sources.indexOf(page);
    const link = (to: Source | undefined) =>
      to && { title: to.title, href: layout.pageHref(page.document, to.document) };
    return {
      html: code.bodies[at] ?? "",
      ...(layout.together &&
        !alone && {
          id: layout.idPrefix(page.document).replace(/--$/, ""),
          windowTitle: windowTitle(page),
        }),
      previous: link(sources[at - 1]),
      next: link(sources[at + 1]),
    };
  };
  const menu = (page: Source): SiteMenu => ({
    ...(siteTitle && { title: siteTitle }),
    home: layout.pageHref(page.document, first.document),
    sections: plan.sections.map(({ title, documents }) => ({
      ...(title && { title }),
      pages: sources
        .filter(({ document }) => documents.includes(document))
        .map((to) => ({
          title: to.title,
          href: layout.pageHref(page.document, to.document),
          current: !layout.together && to === page,
        })),
    })),
  });
  const pages = (layout.together ? [sources] : sources.map((page) => [page])).map(
    (shown): SitePage => {
      const page = shown[0] as Source;
      const body = renderer.renderPage(shown.map(article), alone ? undefined : menu(page));
      const behaviors = new Set(
        [...body.matchAll(/ data-behavior="([^"]*)"/g)].flatMap(([, name = ""]) => name.split(" ")),
      );
      return {
        document: page.document,
        title: windowTitle(page),
        body,
        scripts: renderer.scripts.map(({ name }) => name).filter((name) => behaviors.has(name)),
        remote: [...new Set(shown.flatMap((one) => remote.get(one) ?? []))],
      };
    },
  );

  const { rootAttributes } = renderer;
  const rootClass = rootAttributes.class ?? "";
  const html = pages.map(({ body }) => body).join("");
  const scripts = renderer.scripts.filter(({ name }) =>
    pages.some((page) => page.scripts.includes(name)),
  );
  // A script can use a variable that no rule does.
  const users = [html, ...scripts.map((script) => script.code)].join("");
  const names = markupNames(`<html class="${rootClass}"><body>${html}`);
  const css = usedCss([...renderer.css, ...parseCss(code.css)], names, users);
  return {
    title: alone ? first.title : siteTitle || first.title,
    pages,
    rootAttributes,
    css: formatCss(css),
    fonts: await subsetFonts(fontUse(html, rootClass, css)),
    scripts,
    problems,
    documents,
  };
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function readSource(
  provider: SessionFileProvider,
  root: string,
  document: string,
  sessionId: string | undefined,
): Promise<Source> {
  const { data, resolvedPath: file } = await provider.read(path.posix.join(root, document));
  const frontmatter = documentFrontmatter(Buffer.from(data).toString("utf8"));
  const compiled = await compileMarkdownFile(
    frontmatter.rest,
    path.extname(file).toLowerCase() === ".mdx" ? "mdx" : "md",
    dataReader({ sessionId, files: { provider, dir: path.dirname(file) } }),
  );
  const trees = compiled.blocks.map((block) => block.tree);
  return {
    document,
    file,
    title: frontmatter.title || documentTitle(trees) || path.basename(file),
    compiled,
    anchors: documentAnchors(trees),
  };
}

/** Where links between files lead: to the pages of `sources`, and else where `source` says. */
function pageLinks(
  provider: SessionFileProvider,
  sources: readonly Source[],
  layout: SiteLayout,
  source: SourceLinks | undefined,
): (from: Source, target: FileTarget) => Promise<FileLink> {
  const byPath = new Map(sources.map((page) => [page.file, page]));
  // A link to a directory goes to the page that stands for it.
  for (const page of [...sources].sort((a, b) => indexRank(a.file) - indexRank(b.file))) {
    const dir = path.posix.dirname(page.file);
    if (indexRank(page.file) < 2 && !byPath.has(dir)) byPath.set(dir, page);
  }
  return async (from, target) => {
    if (target.rev || target.diff) return (await source?.(target)) ?? {};
    let file: string;
    try {
      file = (await provider.stat(target.path)).resolvedPath.replace(/(?<=.)\/$/, "");
    } catch {
      // The document check reports a file that is missing.
      return {};
    }
    const page = byPath.get(file);
    if (!page) return (await source?.({ ...target, path: file })) ?? {};
    const anchor = target.anchor && matchAnchor(page.anchors, target.anchor);
    return {
      href: layout.pageHref(from.document, page.document, anchor),
      ...(target.anchor &&
        !anchor && { problem: `${page.document} has no heading or figure with this id.` }),
    };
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
