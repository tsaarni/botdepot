/**
 * Checks a Markdown or MDX file for what would show wrong in the file viewer: diagrams that do not
 * compile, unclosed tags, and links, images, and excerpts whose target is missing.
 */
import path from "node:path";
import { type DocumentAnchors, matchAnchor } from "../../document/anchors.ts";
import type { ArtifactDiagnostic, DrawnFigure, MarkdownNode } from "../../protocol/ws-ui.ts";
import {
  type FileTarget,
  parseFileLinkHref,
  parseLineRange,
  resolveLinkFromFile,
} from "../../shared/file-links.ts";
import { HostFsError, MAX_HOST_FILE_BYTES } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { dataReader } from "./chart-data.ts";
import { IMAGE_MIME, MARKDOWN_EXTS, parseDiffSpec } from "./files.ts";
import { type CompiledFile, compileMarkdownFile, drawingOf, stepTextsOf } from "./markdown.ts";
import { svgLinks } from "./svg-links.ts";

/** One problem of a document, on `line` of the file, from 1. */
export interface DocumentDiagnostic extends ArtifactDiagnostic {
  line: number;
  /** What it is about, such as `diagram "flow"`. */
  subject?: string;
}

export interface DocumentReport {
  /** Absolute path of the document on the session's host. */
  path: string;
  displayPath: string;
  /** In the order of the document's lines. */
  diagnostics: DocumentDiagnostic[];
}

/** What a check reads besides the document. */
export interface DocumentCheckContext {
  sessionId: string;
  provider: SessionFileProvider;
}

/** Whether `filePath` is a document the viewer renders: Markdown or MDX. */
export function isDocumentPath(filePath: string): boolean {
  return MARKDOWN_EXTS.has(path.extname(filePath).toLowerCase());
}

const documentFormat = (filePath: string) =>
  filePath.toLowerCase().endsWith(".mdx") ? "mdx" : "md";

/** How a figure is written in a document, for messages. */
const DIAGRAM_FORM =
  '`<Diagram id="request-flow">`, a blank line, a ```json block with the diagram\'s JSON, a blank line, `</Diagram>`';

/** What the checks look at: a compiled tag, and the source `line` its problems are reported on. */
interface DocumentElement {
  tag: string;
  props: Record<string, unknown>;
  node: MarkdownNode;
  line: number;
}

function collectElements(node: MarkdownNode, line: number, into: DocumentElement[]): void {
  const props = node.properties ?? {};
  const own = typeof props.dataLines === "string" ? Number.parseInt(props.dataLines, 10) : line;
  if (node.tagName) into.push({ tag: node.tagName, props, node, line: own });
  for (const child of node.children ?? []) collectElements(child, own, into);
  const drawing = drawingOf(node);
  for (const tree of stepTextsOf(node)) collectElements(tree, own, into);
  for (const href of drawing ? svgLinks(drawing.svg) : [])
    into.push({ tag: "a", props: { href }, node, line: own });
}

const stringProp = (el: DocumentElement, name: string): string | undefined => {
  const value = el.props[name];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
};

/** The anchors in a document's compiled blocks. */
export function documentAnchors(trees: readonly MarkdownNode[]): DocumentAnchors {
  const elements: DocumentElement[] = [];
  for (const tree of trees) collectElements(tree, 1, elements);
  const figures = elements.filter((el) => el.tag === "Diagram");
  return {
    headings: new Set(elements.flatMap((el) => stringProp(el, "dataAnchor") ?? [])),
    figures: new Set(figures.flatMap((el) => stringProp(el, "id")?.toLowerCase() ?? [])),
  };
}

/** A file a link or excerpt names: its text, or null for a directory or a file too large to read. */
interface TargetFile {
  text: string | null;
  isDirectory?: boolean;
}

/** Reads the files a document points at, each once. */
class Targets {
  private readonly provider: SessionFileProvider;
  private readonly files = new Map<string, Promise<TargetFile>>();

  constructor(provider: SessionFileProvider) {
    this.provider = provider;
  }

  /** The file `target` shows; rejects with the reason it cannot be shown. */
  file(target: FileTarget): Promise<TargetFile> {
    const key = `${target.path}\0${target.rev ?? ""}\0${target.diff ?? ""}`;
    let file = this.files.get(key);
    if (!file) {
      file = this.read(target);
      this.files.set(key, file);
    }
    return file;
  }

  private async read(target: FileTarget): Promise<TargetFile> {
    try {
      return await this.readText(target);
    } catch (err) {
      // The viewer lists a directory.
      if (err instanceof HostFsError && err.code === "EISDIR") {
        return { text: null, isDirectory: true };
      }
      throw err;
    }
  }

  private async readText(target: FileTarget): Promise<TargetFile> {
    const { provider } = this;
    if (target.diff) {
      const spec = parseDiffSpec(target.diff);
      if (!spec) throw new HostFsError("BAD_REVISION", `Not a diff: ${target.diff}`);
      const base = await provider.revision(
        target.path,
        spec.base,
        spec.mergeBase ? spec.head : undefined,
      );
      try {
        return spec.head
          ? textFile(await provider.readAt(target.path, spec.head))
          : textFile(await provider.read(target.path));
      } catch (err) {
        // A file the change deletes shows its older side.
        if (!(err instanceof HostFsError) || err.code !== "ENOENT") throw err;
        return textFile(await provider.readAt(target.path, base.commit));
      }
    }
    if (target.rev) return textFile(await provider.readAt(target.path, target.rev));
    const stat = await provider.stat(target.path);
    if (stat.isDirectory) return { text: null, isDirectory: true };
    if (stat.size > MAX_HOST_FILE_BYTES) return { text: null };
    return textFile(await provider.read(stat.resolvedPath));
  }
}

function textFile({ data }: { data: Uint8Array }): TargetFile {
  return { text: Buffer.from(data).toString("utf8") };
}

/** How many lines `text` shows; a final line break starts no line. */
function lineCount(text: string): number {
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? Math.max(1, lines - 1) : lines;
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Check the document at `filePath` on the session's host, compiled as the file viewer compiles it.
 * Web links are not checked. Throws when the document itself cannot be read or is not Markdown.
 */
export async function checkDocument(
  ctx: DocumentCheckContext,
  filePath: string,
): Promise<DocumentReport> {
  if (!isDocumentPath(filePath)) {
    throw new Error(`${filePath} is not a document. Name a .md or .mdx file.`);
  }
  const { provider } = ctx;
  const read = await provider.read(filePath);
  const document = read.resolvedPath;
  const text = Buffer.from(read.data).toString("utf8");
  const compiled = await compileMarkdownFile(
    text,
    documentFormat(document),
    dataReader({ sessionId: ctx.sessionId, files: { provider, dir: path.dirname(document) } }),
  );
  return {
    path: document,
    displayPath: read.displayPath,
    diagnostics: await checkCompiled(provider, document, compiled),
  };
}

/**
 * What would show wrong in the `compiled` document whose absolute path is `document`, with the
 * problems its compiler found, in the order of its lines.
 */
export async function checkCompiled(
  provider: SessionFileProvider,
  document: string,
  { blocks, problems }: Pick<CompiledFile, "blocks" | "problems">,
): Promise<DocumentDiagnostic[]> {
  const trees = blocks.map((block) => block.tree);
  const elements: DocumentElement[] = [];
  for (const tree of trees) collectElements(tree, 1, elements);

  const diagnostics: DocumentDiagnostic[] = [...problems];
  const report = (
    el: DocumentElement,
    severity: DocumentDiagnostic["severity"],
    code: string,
    subject: string,
    message: string,
  ) => diagnostics.push({ severity, code, subject, message, line: el.line });

  const targets = new Targets(provider);
  const anchors = documentAnchors(trees);

  /** Check the file and lines that `target`, relative to the document, points at. */
  const checkTarget = async (
    el: DocumentElement,
    code: string,
    subject: string,
    target: FileTarget,
  ) => {
    const resolved = resolveLinkFromFile(target, document);
    let file: TargetFile;
    try {
      file = await targets.file(resolved);
    } catch (err) {
      report(
        el,
        "error",
        code,
        subject,
        `${reasonOf(err)}. Paths in a document start from its own directory.`,
      );
      return;
    }
    const { startLine, endLine = startLine } = target;
    if (file.isDirectory && code === "IMAGE") {
      report(el, "error", code, subject, "This is a directory.");
      return;
    }
    if (file.isDirectory && (code === "EXCERPT" || startLine !== undefined)) {
      report(el, "error", code, subject, "This is a directory, which has no lines to show.");
      return;
    }
    if (startLine !== undefined && endLine !== undefined) {
      if (startLine < 1 || endLine < startLine) {
        report(
          el,
          "error",
          code,
          subject,
          "Lines count from 1, and a range starts at its lower one.",
        );
        return;
      }
    }
    // A browser shows a large image, but no more than the host sends.
    if (file.text === null) {
      if (code === "IMAGE") report(el, "error", code, subject, "The file is over 10 MB.");
      return;
    }
    const last = endLine;
    const count = lineCount(file.text);
    if (last !== undefined && last > count) {
      report(
        el,
        "error",
        code,
        subject,
        `The file has ${count} lines, so line ${last} is missing.`,
      );
    }
  };

  const figureIds = new Set<string>();
  const checkElement = async (el: DocumentElement): Promise<void> => {
    if (el.tag === "Diagram") {
      const id = stringProp(el, "id") ?? "";
      const subject = `diagram "${id}"`;
      const drawn = el.props.drawn as DrawnFigure | undefined;
      if (drawn) {
        if (figureIds.has(id.toLowerCase()))
          report(el, "error", "DUPLICATE_ID", subject, "Another figure has this id. Rename one.");
        figureIds.add(id.toLowerCase());
        for (const d of drawn.diagnostics) report(el, d.severity, d.code, subject, d.message);
        if (el.props.height !== undefined)
          report(
            el,
            "warning",
            "HEIGHT",
            subject,
            "The tag has a `height`, which does nothing: a figure fits what it shows. Remove it.",
          );
      } else {
        report(
          el,
          "error",
          "NO_DIAGRAM",
          subject,
          `It is empty, so there is nothing to draw. Write ${DIAGRAM_FORM}.`,
        );
      }
      return;
    }
    if (el.tag === "Excerpt") {
      const file = stringProp(el, "path");
      if (!file) {
        report(el, "error", "EXCERPT", "excerpt", "It needs a `path`.");
        return;
      }
      const lines = stringProp(el, "lines");
      const { startLine } = parseLineRange(lines);
      // `parseLineRange` mends a reversed range, which is still a mistake to report.
      const endLine = Number(/(\d+)\D*$/.exec(lines ?? "")?.[1] ?? startLine);
      if (lines && startLine === undefined) {
        report(el, "error", "EXCERPT", `excerpt "${file}"`, "`lines` takes `N` or `N-M`.");
        return;
      }
      const rev = stringProp(el, "rev");
      const diff = stringProp(el, "diff");
      await checkTarget(el, "EXCERPT", `excerpt "${file}"`, {
        path: file,
        ...(startLine !== undefined ? { startLine, endLine } : {}),
        ...(diff ? { diff } : rev ? { rev } : {}),
      });
      return;
    }
    if (el.tag === "FileTree" && el.props.entries === undefined) {
      report(el, "error", "FILE_TREE", "file tree", "It must hold one nested bullet list.");
      return;
    }
    if (el.tag === "Icon" && el.props.body === undefined) {
      const name = stringProp(el, "name") ?? "";
      report(el, "warning", "ICON", `icon "${name}"`, "There is no Lucide icon with this name.");
      return;
    }
    if (el.tag !== "a" && el.tag !== "img") return;
    const href = stringProp(el, el.tag === "a" ? "href" : "src");
    if (!href) return;
    const isImage = el.tag === "img";
    const code = isImage ? "IMAGE" : "LINK";
    const subject = `${isImage ? "image" : "link"} "${href}"`;
    if (href.startsWith("artifact:")) {
      report(el, "error", code, subject, "A document names files by path, not by artifact id.");
      return;
    }
    if (href.startsWith("#")) {
      if (isImage) report(el, "error", code, subject, "An image needs the path of an image file.");
      // `#ui:` links point at BotDepot's own screen.
      else if (!href.startsWith("#ui:") && href.length > 1 && !matchAnchor(anchors, href)) {
        report(el, "error", code, subject, "The document has no heading or figure with this id.");
      }
      return;
    }
    const target = parseFileLinkHref(href);
    if (!target && /^[?]/.test(href)) {
      report(el, "error", code, subject, "It names no file. Write the path before the `?`.");
    }
    if (!target) return;
    if (isImage && !IMAGE_MIME[path.extname(target.path).toLowerCase()]) {
      report(el, "error", code, subject, "The file is not an image type a browser shows.");
      return;
    }
    await checkTarget(el, code, subject, target);
  };
  // One at a time, so a document with many links never floods the host connection.
  for (const el of elements) await checkElement(el);

  return diagnostics.sort((a, b) => a.line - b.line);
}

/** `2 errors, 1 warning`, or `no problems`. */
function countSummary(diagnostics: readonly DocumentDiagnostic[]): string {
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.length - errors;
  const parts = [
    errors ? `${errors} error${errors === 1 ? "" : "s"}` : "",
    warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return parts.join(", ") || "no problems";
}

/** The report as an agent reads it: a summary line, then one line per problem. */
export function formatDocumentReport(report: DocumentReport): string {
  return [
    `${report.displayPath}: ${countSummary(report.diagnostics)}`,
    ...report.diagnostics.map(formatDiagnostic),
  ].join("\n");
}

export function formatDiagnostic(d: DocumentDiagnostic): string {
  return `- ${d.severity} line ${d.line}${d.subject ? `, ${d.subject}` : ""}: ${d.message} (${d.code})`;
}
