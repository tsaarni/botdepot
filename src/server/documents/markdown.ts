/**
 * Per-block Markdown compiler with JSX components, Shiki `<SourceView />` code blocks, Temml
 * MathML, `<FileTree>`/`<Columns>` transforms, and a Markdown fallback. It sends each block to the
 * browser as a tree of plain data, never as code.
 */
import { createHash } from "node:crypto";
import { fromHtml } from "hast-util-from-html";
import { mdxJsxFromMarkdown } from "mdast-util-mdx-jsx";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { mdxMd } from "micromark-extension-mdx-md";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import temml from "temml";
import { type Processor, unified } from "unified";
import type { ReadData } from "../../diagram-next/data.ts";
import { isSvgDiagram, type SvgDiagram } from "../../diagram-next/svg-diagram.ts";
import { headingAnchors } from "../../document/anchors.ts";
import { markdownComponentNames } from "../../document/markdown-components.ts";
import { alertKinds, type FileTreeEntry } from "../../document/page-module.ts";
import type { Playable } from "../../figure/recording.ts";
import type { CompiledBlock, DrawnFigure, MarkdownNode } from "../../protocol/ws-ui.ts";
import { splitFrontmatter } from "../base/frontmatter.ts";
import { type ScriptBudget, scriptBudget } from "./animation-recording.ts";
import { compileFigure } from "./artifacts.ts";
import { type MarkdownBlock, markdownBlocks, splitMarkdownBlocks } from "./blocks.ts";
import { readFigureContent } from "./figure-source.ts";
import { highlightCodeLines, highlightPatch } from "./highlight.ts";
import { lucideIcons } from "./lucide-icons.ts";
import { parseDiffBlock } from "./patch-text.ts";

interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  /** A string, `null` for a bare attribute, or an `{expression}`, which gives no prop. */
  value: string | null | { type: "mdxJsxAttributeValueExpression"; value: string };
}

/** A `{...spread}` attribute; it has no name. */
interface MdxJsxExpressionAttribute {
  type: "mdxJsxExpressionAttribute";
  value: string;
}

interface HastNode {
  type: string;
  name?: string;
  tagName?: string;
  value?: string;
  attributes?: (MdxJsxAttribute | MdxJsxExpressionAttribute)[];
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { line: number }; end: { line: number } };
}

/**
 * Calls `fn` on `node` and every node below it, depth first. When `fn` returns `false`, the walk
 * skips that node's children.
 */
function visit(node: HastNode, fn: (node: HastNode) => unknown): void {
  if (fn(node) === false) return;
  for (const child of node.children ?? []) visit(child, fn);
}

function extractText(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  if (!node.children) return "";
  return node.children.map(extractText).join("");
}

function languageFromCodeNode(node: HastNode): string {
  const cls = node.properties?.className;
  const list = Array.isArray(cls) ? cls : typeof cls === "string" ? cls.split(/\s+/) : [];
  for (const name of list) {
    if (typeof name === "string" && name.startsWith("language-")) {
      return name.slice("language-".length);
    }
  }
  return "text";
}

/**
 * Rehype plugin that runs fenced `<pre><code>` blocks through our shared Shiki highlighter and
 * attaches structured `HighlightedLine[]` payloads so the client renders them with `<SourceView />`.
 * A `diff` block with added or removed lines gets `HighlightedDiffResponse[]` instead, drawn like a
 * file diff.
 */
function rehypeShiki() {
  return async (tree: HastNode) => {
    const tasks: Array<Promise<void>> = [];
    visit(tree, (node) => {
      if (node.type !== "element" || node.tagName !== "pre") return;
      const codeNode = node.children?.find((c) => c.type === "element" && c.tagName === "code");
      if (!codeNode) return;
      const rawCode = extractText(codeNode);
      if (rawCode.length > 0) {
        tasks.push(
          fencedCodeProperties(rawCode, languageFromCodeNode(codeNode)).then((props) => {
            node.properties = { ...(node.properties ?? {}), ...props, "data-raw-code": rawCode };
          }),
        );
      }
      return false;
    });
    await Promise.all(tasks);
  };
}

async function fencedCodeProperties(code: string, lang: string): Promise<Record<string, string>> {
  if (["diff", "patch"].includes(lang.toLowerCase())) {
    const files = await highlightPatch(parseDiffBlock(code));
    if (files.length > 0) return { "data-language": "diff", "data-patch": JSON.stringify(files) };
  }
  const res = await highlightCodeLines(code, lang);
  return { "data-language": res.language, "data-source-lines": JSON.stringify(res.lines) };
}

function hasClass(node: HastNode | undefined, name: string): boolean {
  const cls = node?.properties?.className;
  return Array.isArray(cls) ? cls.includes(name) : cls === name;
}

/** Renders TeX to MathML hast nodes; Temml reports parse errors inline instead of throwing. */
function mathNodes(tex: string, displayMode: boolean): HastNode[] {
  const html = temml.renderToString(tex, { displayMode, throwOnError: false });
  return fromHtml(html, { fragment: true }).children as HastNode[];
}

/**
 * Rehype plugin that replaces `remark-math` output (`code.math-inline`, `pre > code.math-display`)
 * with Temml MathML, so math renders natively in the browser without client-side TeX code.
 */
function rehypeMath() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "element") {
          walk(child);
          return [child];
        }
        const inner = child.tagName === "pre" ? child.children?.[0] : undefined;
        if (inner?.tagName === "code" && hasClass(inner, "math-display")) {
          return mathNodes(extractText(inner), true);
        }
        if (child.tagName === "code" && hasClass(child, "math-inline")) {
          return mathNodes(extractText(child), false);
        }
        walk(child);
        return [child];
      });
    };
    walk(tree);
  };
}

interface MdastNode {
  type: string;
  value?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MdastNode[];
}

/** True when a `$…$` span reads as prose with prices, not math (Pandoc's rule). */
function isPriceSpan(source: string, start: number, end: number): boolean {
  const content = source.slice(start + 1, end - 1);
  return /^\s|\s$/.test(content) || /\d/.test(source[end] ?? "");
}

/**
 * Remark plugin that turns a single-dollar `inlineMath` back into text when the span opens or
 * closes on whitespace or the closing `$` precedes a digit, so "$5 and $10" stays prose.
 */
function remarkDollarPrices() {
  return (tree: MdastNode, file: { value: unknown }) => {
    const source = String(file.value);
    const walk = (node: MdastNode) => {
      for (const [i, child] of (node.children ?? []).entries()) {
        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        if (
          child.type === "inlineMath" &&
          start !== undefined &&
          end !== undefined &&
          !source.startsWith("$$", start) &&
          isPriceSpan(source, start, end)
        ) {
          node.children?.splice(i, 1, { type: "text", value: source.slice(start, end) });
        } else {
          walk(child);
        }
      }
    };
    walk(tree);
  };
}

/**
 * Remark plugin that parses JSX tags (`<Diagram id="x" />`) and nothing else from MDX syntax: no
 * `{expressions}` and no `import`/`export`, so such text stays text. Like MDX, it turns off raw
 * HTML, indented code, and `<url>` autolinks, which would read tags differently. An attribute
 * expression such as `lines={x}` is only brace-counted and gives no prop.
 */
function remarkJsx(this: Processor) {
  const data = this.data();
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), mdxMd(), mdxJsx()];
  data.fromMarkdownExtensions = [...(data.fromMarkdownExtensions ?? []), mdxJsxFromMarkdown()];
  return unravelJsxParagraphs;
}

/** Components that stand as blocks; inline ones (`<Icon>`, `<Badge>`) stay in their `<p>`. */
const BLOCK_COMPONENTS = new Set(["Diagram", "Excerpt", "FileTree", "Columns", "Panel"]);

/**
 * Like MDX, lift block components out of a paragraph that holds only them and whitespace, so a
 * line such as `<Panel label="a">Text.</Panel>` is a child of its `<Columns>`, not of a `<p>`.
 */
function unravelJsxParagraphs(tree: HastNode): void {
  visit(tree, (node) => {
    if (!node.children?.length) return;
    node.children = node.children.flatMap((child) => {
      const parts = child.type === "paragraph" ? (child.children ?? []) : [];
      const tags = parts.filter((c) => c.type === "mdxJsxTextElement");
      const onlyTags =
        tags.length > 0 &&
        parts.every(
          (c) =>
            (c.type === "mdxJsxTextElement" && BLOCK_COMPONENTS.has(c.name ?? "")) ||
            (c.type === "text" && !c.value?.trim()),
        );
      if (!onlyTags) return [child];
      return tags.map((tag) => ({ ...tag, type: "mdxJsxFlowElement" }));
    });
  });
}

function literalAttribute(node: HastNode, name: string): string | undefined {
  const attr = node.attributes?.find((a) => a.type === "mdxJsxAttribute" && a.name === name);
  return attr && typeof attr.value === "string" ? attr.value : undefined;
}

function listEntry(item: HastNode): FileTreeEntry {
  const children = item.children ?? [];
  const nested = children.find((c) => c.type === "element" && c.tagName === "ul");
  const inline = children.flatMap((c) =>
    c === nested ? [] : c.type === "element" && c.tagName === "p" ? (c.children ?? []) : [c],
  );
  const lead = inline.find((c) => !(c.type === "text" && !(c.value ?? "").trim()));
  const highlight = lead?.type === "element" && lead.tagName === "strong";
  const all = inline.map(extractText).join("").trim();
  const [word = "", ...rest] = highlight && lead ? [extractText(lead).trim()] : all.split(/\s+/);
  const comment = (highlight ? all.slice(word.length) : rest.join(" ")).trim();
  const directory = word.endsWith("/") || Boolean(nested);
  return {
    name: directory ? word.replace(/\/$/, "") : word,
    kind: word === "…" || word === "..." ? "more" : directory ? "directory" : "file",
    ...(comment ? { comment } : {}),
    ...(highlight ? { highlight } : {}),
    ...(nested ? { children: listEntries(nested) } : {}),
  };
}

function listEntries(list: HastNode): FileTreeEntry[] {
  return (list.children ?? [])
    .filter((c) => c.type === "element" && c.tagName === "li")
    .map(listEntry);
}

function transformAlert(quote: HastNode) {
  const children = quote.children ?? [];
  const first = children.find((c) => c.type === "element");
  if (first?.tagName !== "p" || !first.children?.length) return;
  const text = first.children[0];
  if (text?.type !== "text" || typeof text.value !== "string") return;
  const marker = /^\[!(\w+)\][ \t]*\n?/.exec(text.value);
  if (!marker?.[1]) return;
  const kind = marker[1].toLowerCase();
  if (!(alertKinds as readonly string[]).includes(kind)) return;
  quote.properties = { ...(quote.properties ?? {}), dataAlert: kind };
  text.value = text.value.slice(marker[0].length);
  if (!text.value) first.children.shift();
  if (first.children[0]?.type === "element" && first.children[0].tagName === "br") {
    first.children.shift();
  }
  if (!first.children.length) {
    const idx = children.indexOf(first);
    if (idx !== -1) children.splice(idx, 1);
  }
}

/** Rehype plugin that turns `> [!NOTE]` (and tip/important/warning/caution) blockquotes into alerts. */
function rehypeAlerts() {
  return (tree: HastNode) => {
    visit(tree, (node) => {
      if (node.type === "element" && node.tagName === "blockquote") transformAlert(node);
    });
  };
}

/** The `<Icon>` attributes authors may set; the server adds `body`. */
const ICON_ATTRIBUTES = new Set(["name", "tone", "spin"]);

/**
 * Props the server computes. An author's attribute of the same name is ignored, so `body` (raw
 * SVG), `drawn` (a figure's drawing and script), and `view` (an exported excerpt's lines) only ever
 * come from the server.
 */
const SERVER_PROPS = new Set(["body", "drawn", "entries", "labels", "view"]);

/** A JSX node with the props the server computed for it, added to its literal attributes. */
interface JsxNode extends HastNode {
  computed?: Record<string, unknown>;
}

function isJsx(node: HastNode): node is JsxNode {
  return node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement";
}

function compute(node: JsxNode, name: string, value: unknown) {
  node.computed = { ...node.computed, [name]: value };
}

/**
 * Rehype plugin that resolves `<Icon name>` to its Lucide `body`, turns a `<FileTree>` Markdown
 * list into `entries`, and collects `<Panel label="...">` names into `labels` on `<Columns>`,
 * in order. `entries` and `labels` are JSON strings, since the browser's renderer
 * would join arrays into one string.
 */
function rehypeComponents() {
  return (tree: HastNode) => {
    visit(tree, (node) => {
      if (!isJsx(node)) return;
      if (node.name === "Icon") {
        const name = literalAttribute(node, "name")?.trim().toLowerCase();
        const body = name ? lucideIcons().body(name) : undefined;
        if (body) compute(node, "body", body);
        return false;
      }
      if (node.name === "FileTree") {
        const content = (node.children ?? []).filter(
          (c) => !(c.type === "text" && !(c.value ?? "").trim()),
        );
        const list = content[0];
        if (content.length === 1 && list?.type === "element" && list.tagName === "ul") {
          node.children = [];
          compute(node, "entries", JSON.stringify(listEntries(list)));
        }
        return false;
      }
      if (node.name === "Columns") {
        const labels: string[] = [];
        for (const child of node.children ?? []) {
          if (!isJsx(child) || child.name !== "Panel") continue;
          const label = literalAttribute(child, "label");
          if (label?.trim() && !labels.includes(label)) labels.push(label);
        }
        compute(node, "labels", JSON.stringify(labels));
      }
    });
  };
}

/** A key for the block `source`; `index` tells apart blocks with the same text. */
function blockCacheKey(index: number, source: string): string {
  const digest = createHash("sha1").update(source).digest("hex").slice(0, 10);
  return `${index}:${digest}`;
}

const MARKDOWN_COMPONENTS = new Set<string>(markdownComponentNames);

/**
 * Remark plugin for `.mdx` files: compiles what each `<Diagram>` holds and gives the tag `drawn`,
 * the result, and the `id` "diagram" when it has none. An empty tag gets no `drawn`. Charts read
 * their data through the file's `data.readData`, and scripts share its `data.budget`.
 */
function remarkDrawFigures() {
  return async (tree: HastNode, file: { data: object }) => {
    const { readData, budget } = file.data as Pick<FileBlockContext, "readData" | "budget">;
    const figures: JsxNode[] = [];
    visit(tree, (node) => {
      if (isJsx(node) && node.name === "Diagram" && node.children?.length) figures.push(node);
    });
    for (const node of figures) {
      const content = readFigureContent(node.children ?? []);
      node.children = [];
      const { compiled, animation, diagnostics } = await compileFigure(content, stepTextTree, {
        ...(readData && { readData }),
        ...(budget && { budget }),
      });
      if (!literalAttribute(node, "id")) compute(node, "id", "diagram");
      const drawn: DrawnFigure = {
        compiled: compiled ?? null,
        ...(animation ? { animation } : {}),
        diagnostics,
      };
      compute(node, "drawn", drawn);
    }
  };
}

/** A JSX node's props: its string and bare attributes, then what the server computed. */
function jsxProperties(node: JsxNode): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const a of node.attributes ?? []) {
    if (a.type !== "mdxJsxAttribute" || SERVER_PROPS.has(a.name)) continue;
    if (node.name === "Icon" && !ICON_ATTRIBUTES.has(a.name)) continue;
    if (a.value === null) properties[a.name] = true;
    else if (typeof a.value === "string") properties[a.name] = a.value;
  }
  return { ...properties, ...node.computed };
}

/** URL schemes a link or image may use: web, mail, workspace files, and artifacts. */
const SAFE_SCHEMES = new Set(["http", "https", "mailto", "file", "artifact"]);

/** Whether `url` is relative, an anchor, or uses a safe scheme, so it can never run script. */
function isSafeUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  // Browsers drop control characters, such as a tab in `java\tscript:`, before reading the scheme.
  const cleaned = [...url].filter((c) => c > "\u001f" && c !== "\u007f").join("");
  const scheme = /^\s*([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned)?.[1];
  return scheme === undefined || SAFE_SCHEMES.has(scheme.toLowerCase());
}

/** `properties` without an `href` or `src` whose scheme could run script, such as `javascript:`. */
function safeProperties(properties: Record<string, unknown>): Record<string, unknown> {
  const unsafe = ["href", "src"].filter((k) => k in properties && !isSafeUrl(properties[k]));
  if (!unsafe.length) return properties;
  return Object.fromEntries(Object.entries(properties).filter(([k]) => !unsafe.includes(k)));
}

/** Elements and components a reader can quote from a file, which carry their source lines. */
const LINE_MARKED = new Set(
  "h1 h2 h3 h4 h5 h6 p li pre blockquote table tr hr Diagram Excerpt FileTree Columns Panel".split(
    " ",
  ),
);

/** The `data-lines` of a node, such as `12-14`, in a file whose block starts on `firstLine`. */
function sourceLines(node: HastNode, firstLine: number | undefined): Record<string, unknown> {
  const { position } = node;
  const name = node.tagName ?? node.name ?? "";
  if (firstLine === undefined || !position || !LINE_MARKED.has(name)) return {};
  const offset = firstLine - 1;
  return { dataLines: `${position.start.line + offset}-${position.end.line + offset}` };
}

/**
 * The tree as plain data for the browser: a BotDepot component becomes an element named after it,
 * any other JSX tag gives way to its children, and source positions are left out. Expression
 * attributes have no value without running code, so they become no prop, and a link or image
 * with an unsafe URL loses it. In a file, `firstLine` is the line its block starts on, and what a
 * reader can quote carries its lines as `data-lines`.
 */
function plainTree(node: HastNode, firstLine?: number): MarkdownNode[] {
  const children = (node.children ?? []).flatMap((child) => plainTree(child, firstLine));
  const lines = sourceLines(node, firstLine);
  if (isJsx(node)) {
    if (!node.name || !MARKDOWN_COMPONENTS.has(node.name)) return children;
    return [
      {
        type: "element",
        tagName: node.name,
        properties: { ...jsxProperties(node), ...lines },
        children,
      },
    ];
  }
  return [
    {
      type: node.type,
      ...(node.tagName !== undefined ? { tagName: node.tagName } : {}),
      ...(node.properties !== undefined || lines.dataLines
        ? { properties: { ...safeProperties(node.properties ?? {}), ...lines } }
        : {}),
      ...(node.value !== undefined ? { value: node.value } : {}),
      ...(node.children !== undefined ? { children } : {}),
    },
  ];
}

/** A Markdown processor; with `jsx` it reads component tags, with `fileMdx` it also draws diagrams. */
function processor(jsx: boolean, fileMdx: boolean) {
  return unified()
    .use(remarkParse)
    .use(jsx ? [remarkJsx] : [])
    .use([remarkGfm, remarkMath, remarkDollarPrices])
    .use(fileMdx ? [remarkDrawFigures] : [])
    .use(remarkRehype, { passThrough: ["mdxJsxFlowElement", "mdxJsxTextElement"] })
    .use(jsx ? [rehypeComponents] : [])
    .use([rehypeAlerts, rehypeMath, rehypeShiki])
    .freeze();
}

// Every plugin keeps its state per run, so one processor serves every block.
const processors = {
  plain: processor(false, false),
  jsx: processor(true, false),
  fileMdx: processor(true, true),
};

/** What compiling a block of a file takes beyond its text. */
interface FileBlockContext {
  /** The line of the file the block starts on, from 1. */
  line: number;
  /** Reads the data of the block's charts. */
  readData?: ReadData;
  /** The time that the scripts of the file share. */
  budget?: ScriptBudget;
  /** Called for each tag that names no component; only its content shows. */
  onUnknownTag?: (name: string, line: number) => void;
}

/**
 * Parse one block to a tree: as Markdown with JSX tags when `jsx`, or as plain Markdown. With
 * `file`, the tree carries source lines, and with `jsx` too, its diagrams are drawn.
 */
async function blockTree(
  source: string,
  jsx: boolean,
  file?: FileBlockContext,
): Promise<MarkdownNode> {
  const p = processors[!jsx ? "plain" : file ? "fileMdx" : "jsx"];
  const parsed = p.parse(source);
  if (file?.onUnknownTag) {
    visit(parsed as HastNode, (node) => {
      if (!isJsx(node) || !node.name || MARKDOWN_COMPONENTS.has(node.name)) return;
      file.onUnknownTag?.(node.name, file.line + (node.position?.start.line ?? 1) - 1);
    });
  }
  const tree = await p.run(parsed, {
    value: source,
    data: { readData: file?.readData, budget: file?.budget },
  });
  const [root] = plainTree(tree as HastNode, file?.line);
  return root ?? { type: "root", children: [] };
}

/**
 * Parse one Markdown block to a tree the browser renders without running code. A block that fails
 * with JSX tags falls back to Markdown.
 */
export async function compileBlock(source: string, index: number): Promise<CompiledBlock> {
  const key = blockCacheKey(index, source);
  try {
    return { key, index, source, tree: await blockTree(source, true) };
  } catch {
    // Retry only this block as plain Markdown, so an unclosed `<T>` never breaks the message.
    return { key, index, source, tree: await blockTree(source, false) };
  }
}

/** A diagram step's text as the tree the browser renders, with the components a reply may use. */
export async function stepTextTree(text: string): Promise<MarkdownNode> {
  return (await compileBlock(text, 0)).tree;
}

/**
 * Compile a message's blocks, the last one too while it still grows, reusing each of `prev`, the
 * blocks from the last compile, that kept its index and content.
 */
export async function compileMarkdownBlocks(
  markdown: string,
  prev: readonly CompiledBlock[],
): Promise<CompiledBlock[]> {
  const compiled: CompiledBlock[] = [];
  for (const [i, source] of splitMarkdownBlocks(markdown).entries()) {
    const old = prev[i];
    compiled.push(old?.key === blockCacheKey(i, source) ? old : await compileBlock(source, i));
  }
  return compiled;
}

/** Gives each heading of a file its anchor as `data-anchor`, so every reader of it agrees. */
function anchorHeadings(trees: readonly MarkdownNode[]): void {
  const anchorOf = headingAnchors();
  for (const tree of trees) {
    visit(tree, (node) => {
      if (!/^h[1-6]$/.test(node.tagName ?? "")) return;
      const anchor = anchorOf(extractText(node));
      if (anchor) node.properties = { ...node.properties, dataAnchor: anchor };
      return false;
    });
  }
}

/** The drawing of a compiled `<Diagram>` in a file; undefined for any other node or a failed one. */
export function drawingOf(node: MarkdownNode): SvgDiagram | undefined {
  const drawn = node.tagName === "Diagram" ? (node.properties?.drawn as DrawnFigure) : undefined;
  return drawn && isSvgDiagram(drawn.compiled) ? drawn.compiled : undefined;
}

/** The texts of the steps of a compiled `<Diagram>`; for an animation, those of every run. */
export function stepTextsOf(node: MarkdownNode): MarkdownNode[] {
  const drawn = node.tagName === "Diagram" ? (node.properties?.drawn as DrawnFigure) : undefined;
  const playable = drawn?.animation?.playable as Playable | undefined;
  if (playable) return Object.values(playable.texts) as MarkdownNode[];
  return (drawingOf(node)?.steps ?? []).flatMap(({ tree }) => (tree as MarkdownNode) ?? []);
}

/** The title and summary in a document's frontmatter, and its text with blank lines instead, so lines keep their numbers. */
function documentFrontmatter(text: string): { title?: string; summary?: string; rest: string } {
  const frontmatter = splitFrontmatter(text);
  // Without fields it is text between two thematic breaks.
  if (!frontmatter?.fields.size) return { rest: text };
  const { fields, length } = frontmatter;
  return {
    title: fields.get("title"),
    summary: fields.get("summary"),
    rest: text.slice(0, length).replace(/[^\n]/g, "") + text.slice(length),
  };
}

/** Something in a file's Markdown that does not show as written, on `line` of the file. */
export interface MarkdownProblem {
  severity: "error" | "warning";
  code: "TAG_NOT_CLOSED" | "UNKNOWN_TAG";
  message: string;
  line: number;
}

/** A file's compiled blocks and what does not show as written. */
export interface CompiledFile {
  blocks: CompiledBlock[];
  /** The line of the file each block starts on. */
  lines: number[];
  problems: MarkdownProblem[];
  /** From its frontmatter, which no block shows. */
  title?: string;
  summary?: string;
}

/**
 * Compile a `.md` or `.mdx` file for preview. `mdx` keeps BotDepot components and compiles
 * their diagrams, whose charts read their data through `readData`; `md` compiles as plain Markdown.
 * Each heading carries its anchor in the file as `data-anchor`.
 * A block keeps its key when others move around it, so its view keeps its state.
 */
export async function compileMarkdownFile(
  markdown: string,
  format: "md" | "mdx",
  readData?: ReadData,
): Promise<CompiledFile> {
  const problems: MarkdownProblem[] = [];
  const budget = scriptBudget();
  const compile = async ({ source, line }: MarkdownBlock): Promise<MarkdownNode> => {
    if (format === "md") return blockTree(source, false, { line });
    const unknown: MarkdownProblem[] = [];
    try {
      const tree = await blockTree(source, true, {
        line,
        budget,
        ...(readData ? { readData } : {}),
        onUnknownTag: (name, tagLine) =>
          unknown.push({
            severity: "warning",
            code: "UNKNOWN_TAG",
            message: `<${name}> is not a component, so only its content shows. Write text such as a generic type in backticks.`,
            line: tagLine,
          }),
      });
      problems.push(...unknown);
      return tree;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const at = (err as { line?: number | null }).line ?? 1;
      problems.push({
        severity: "error",
        code: "TAG_NOT_CLOSED",
        // The parser's own positions count from the start of the block.
        message: `${reason.replace(/\s*\(\d+:\d+(?:-\d+:\d+)?\)/g, "")}. This block shows as plain Markdown, without components. Close the tag, or write the text in backticks.`,
        line: line + at - 1,
      });
      return blockTree(source, false, { line });
    }
  };
  const { title, summary, rest } = documentFrontmatter(markdown);
  const sources = markdownBlocks(rest);
  const trees = await Promise.all(sources.map(compile));
  anchorHeadings(trees);
  const seen = new Map<string, number>();
  const blocks = sources.map(({ source }, index) => {
    const repeat = seen.get(source) ?? 0;
    seen.set(source, repeat + 1);
    return { key: blockCacheKey(repeat, source), index, source, tree: trees[index] };
  });
  return {
    blocks,
    lines: sources.map(({ line }) => line),
    problems: problems.sort((a, b) => a.line - b.line),
    ...(title && { title }),
    ...(summary && { summary }),
  };
}
