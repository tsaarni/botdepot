/**
 * What a document takes from outside its file, put into its compiled blocks for an exported page:
 * the lines of excerpts, workspace images, and where links go.
 */
import path from "node:path";
import { imageSize } from "image-size";
import { matchAnchor } from "../../document/anchors.ts";
import type { Playable } from "../../figure/recording.ts";
import type { FileViewResponse } from "../../protocol/rest-api.ts";
import type { CompiledBlock, DrawnFigure, MarkdownNode } from "../../protocol/ws-ui.ts";
import {
  type FileTarget,
  parseFileLinkHref,
  parseLineRange,
  resolveLinkFromFile,
} from "../../shared/file-links.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { type DocumentDiagnostic, documentAnchors } from "./document-check.ts";
import { IMAGE_MIME, loadSessionFileView, loadSessionRawFile } from "./files.ts";
import { drawingOf, stepTextsOf } from "./markdown.ts";
import { mapSvgLinks, svgLinks } from "./svg-links.ts";

/** What an exported page holds beyond its document's own text. */
export interface Embedded {
  /** What the page cannot show although the document check finds nothing wrong with it. */
  problems: DocumentDiagnostic[];
  /** The addresses of web images, which the page loads when it opens. */
  remote: string[];
}

/** Where a link leads; without `href` only its text shows. `problem` is what to report about it. */
export interface FileLink {
  href?: string;
  problem?: string;
}

/** The page around a document, which decides the addresses in it. */
export interface PageContext {
  /** The session whose artifacts and files count; a command has none. */
  sessionId?: string;
  provider: SessionFileProvider;
  /** The address of the anchor `#anchor` of the document. */
  anchorHref: (anchor: string) => string;
  /**
   * Where a link to a file leads, its path absolute or from `~`: a page of the export or a web
   * address.
   */
  fileHref: (target: FileTarget) => Promise<FileLink>;
  /** Makes an image part of the export, and returns its address. */
  imageSrc: (image: { name: string; type: string; data: Uint8Array }) => string;
}

const WEB_ADDRESS = /^(https?:|\/\/)/i;

/**
 * Put into `blocks`, compiled from the document at the absolute path `document`, what they name:
 * excerpts get their lines or why these cannot show, and workspace images the address that `page`
 * gives them. A link stays when it goes to the web, into the document, there with the target's
 * real id, or where `page` says, and otherwise gives way to its text. A file that cannot be read
 * shows as missing. Paths in errors start from the session's directory or `~`.
 */
export async function embedContent(
  blocks: readonly CompiledBlock[],
  document: string,
  page: PageContext,
): Promise<Embedded> {
  const { provider } = page;
  const problems: DocumentDiagnostic[] = [];
  const remote = new Set<string>();
  const anchors = documentAnchors(blocks.map((block) => block.tree));
  const shortPaths = await pathShortener(provider);

  const linkHref = async (written: string, line: number): Promise<string | undefined> => {
    const href = written.trim();
    if (/^(https?|mailto):/i.test(href)) return href;
    if (href.startsWith("#ui:")) return undefined;
    if (href.startsWith("#")) {
      const anchor = matchAnchor(anchors, href);
      return anchor && page.anchorHref(anchor);
    }
    const target = href.startsWith("//") ? null : parseFileLinkHref(href);
    if (!target) return undefined;
    const link = await page.fileHref(resolveLinkFromFile(target, document));
    if (link.problem)
      problems.push({
        severity: "warning",
        code: "LINK",
        subject: `link "${href}"`,
        message: shortPaths(link.problem),
        line,
      });
    return link.href;
  };

  const excerpt = async (
    props: Record<string, unknown>,
    line: number,
  ): Promise<FileViewResponse | { error: string } | undefined> => {
    const text = (name: string) => {
      const value = props[name];
      return typeof value === "string" && value.trim() ? value.trim() : undefined;
    };
    const file = text("path");
    if (!file) return undefined;
    props.path = shortPaths(file);
    const [rev, diff] = [text("rev"), text("diff")];
    const target = resolveLinkFromFile(
      { path: file, ...(diff ? { diff } : rev ? { rev } : {}) },
      document,
    );
    try {
      const view = await loadSessionFileView(page.sessionId ?? "", provider, {
        ...target,
        ...parseLineRange(text("lines")),
      });
      if (view.kind !== "code")
        problems.push({
          severity: "warning",
          code: "EXCERPT",
          subject: `excerpt "${file}"`,
          message: `The page shows no lines of a ${view.kind} file. Name some with \`lines\` if it is text.`,
          line,
        });
      return { ...view, displayPath: shortPaths(view.displayPath) };
    } catch (err) {
      return { error: shortPaths(err instanceof Error ? err.message : String(err)) };
    }
  };

  const image = async (props: Record<string, unknown>): Promise<void> => {
    const src = typeof props.src === "string" ? props.src.trim() : "";
    if (WEB_ADDRESS.test(src)) remote.add(src);
    const target = parseFileLinkHref(src);
    if (!target || WEB_ADDRESS.test(src)) return;
    try {
      Object.assign(props, await workspaceImage(page, resolveLinkFromFile(target, document)));
    } catch {
      props.src = shortPaths(src);
      props.dataMissing = true;
    }
  };

  const embed = async (node: MarkdownNode, outerLine: number): Promise<void> => {
    node.properties ??= {};
    const props = node.properties;
    const line =
      typeof props.dataLines === "string" ? Number.parseInt(props.dataLines, 10) : outerLine;
    if (node.tagName === "img") await image(props);
    if (node.tagName === "Excerpt") {
      const view = await excerpt(props, line);
      if (view) props.view = view;
    }
    if (node.tagName === "Diagram" && props.drawn) {
      const drawn = props.drawn as DrawnFigure;
      drawn.diagnostics = drawn.diagnostics.map((d) => ({ ...d, message: shortPaths(d.message) }));
      const drawing = drawingOf(node);
      if (drawing) {
        const hrefs = new Map<string, string | undefined>();
        for (const href of svgLinks(drawing.svg)) hrefs.set(href, await linkHref(href, line));
        const place = (svg: string) => mapSvgLinks(svg, (href) => hrefs.get(href));
        drawing.svg = place(drawing.svg);
        // The stage of an animation holds the diagram once more.
        const playable = drawn.animation?.playable as Playable | undefined;
        if (playable) playable.stage = place(playable.stage);
      }
      for (const tree of stepTextsOf(node)) await embed(tree, line);
    }
    if (!node.children) return;
    // One at a time, so a document with many files never floods the host connection.
    const children: MarkdownNode[] = [];
    for (const child of node.children) {
      await embed(child, line);
      if (child.tagName !== "a") {
        children.push(child);
        continue;
      }
      const href = await linkHref(String(child.properties?.href ?? ""), line);
      if (href === undefined) children.push(...(child.children ?? []));
      else children.push({ ...child, properties: { ...child.properties, href } });
    }
    node.children = children;
  };
  for (const block of blocks) await embed(block.tree, 1);
  return { problems, remote: [...remote] };
}

/** The attributes of an image file as part of the page. Throws when it cannot be read or is no image. */
async function workspaceImage(
  page: PageContext,
  { path: file, rev }: FileTarget,
): Promise<{ src: string; width?: number; height?: number }> {
  const type = IMAGE_MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`${file} is not an image.`);
  const { data } = await loadSessionRawFile(page.provider, file, rev);
  return { src: page.imageSrc({ name: path.basename(file), type, data }), ...displaySize(data) };
}

function displaySize(data: Uint8Array): { width?: number; height?: number } {
  try {
    const { width, height, orientation = 1 } = imageSize(data);
    // A camera's picture can be stored on its side, which orientations from 5 on say.
    const [w, h] = orientation >= 5 ? [height, width] : [width, height];
    return w > 0 && h > 0 ? { width: Math.round(w), height: Math.round(h) } : {};
  } catch {
    return {};
  }
}

async function pathShortener(provider: SessionFileProvider): Promise<(text: string) => string> {
  const resolved = (name: string) =>
    provider.stat(name).then(
      (stat) => stat.resolvedPath.replace(/\/$/, ""),
      () => "",
    );
  const [cwd, home] = await Promise.all([resolved("."), resolved("~")]);
  // Whole names only: `/home/al` is not in `/home/alice` or `/mnt/home/al`.
  const pattern = (dir: string, end: string) =>
    new RegExp(`(?<![\\p{L}\\d_.-])${dir.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}${end}`, "gu");
  const inCwd = pattern(cwd, "/");
  const inHome = pattern(home, "(?![\\p{L}\\d_-]|\\.[\\p{L}\\d_])");
  return (text) => {
    const inside = cwd ? text.replace(inCwd, "") : text;
    return home ? inside.replace(inHome, "~") : inside;
  };
}
