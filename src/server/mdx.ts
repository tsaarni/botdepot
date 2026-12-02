/** Progressive per-block `@mdx-js/mdx` compiler with Shiki `<SourceView />` code blocks, Temml MathML, `<FileTree>`/`<Columns>` transforms, and resilient Markdown fallback. */
import { createHash } from "node:crypto";
import { type CompileOptions, compile } from "@mdx-js/mdx";
import { fromHtml } from "hast-util-from-html";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import temml from "temml";
import { alertKinds, type FileTreeEntry } from "../document/page-module.ts";
import type { CompiledBlock } from "../protocol/ws-ui.ts";
import { splitMarkdownBlocks } from "../shared/blocks.ts";
import { highlightCodeLines } from "./highlight.ts";
import { lucideIcons } from "./lucide-icons.ts";

export { splitMarkdownBlocks };

interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value:
    | string
    | null
    | {
        type: "mdxJsxAttributeValueExpression";
        value: string;
        data: { estree: Record<string, unknown> };
      };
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
 */
function rehypeShiki() {
  return async (tree: HastNode) => {
    const tasks: Array<Promise<void>> = [];

    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "pre" && node.children?.length) {
        const codeNode = node.children.find((c) => c.type === "element" && c.tagName === "code");
        if (codeNode) {
          const lang = languageFromCodeNode(codeNode);
          const rawCode = extractText(codeNode);
          if (rawCode.length > 0) {
            tasks.push(
              highlightCodeLines(rawCode, lang).then((res) => {
                node.properties = {
                  ...(node.properties ?? {}),
                  "data-language": res.language,
                  "data-source-lines": JSON.stringify(res.lines),
                  "data-raw-code": res.sliceText,
                };
              }),
            );
          }
          return;
        }
      }
      if (node.children) {
        for (const child of node.children) walk(child);
      }
    };

    walk(tree);
    await Promise.all(tasks);
  };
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

const remarkPlugins: CompileOptions["remarkPlugins"] = [remarkGfm, remarkMath, remarkDollarPrices];

function jsonToEstree(value: unknown): Record<string, unknown> {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return { type: "Literal", value };
  }
  if (Array.isArray(value)) {
    return { type: "ArrayExpression", elements: value.map(jsonToEstree) };
  }
  if (typeof value === "object") {
    return {
      type: "ObjectExpression",
      properties: Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => ({
          type: "Property",
          kind: "init",
          computed: false,
          shorthand: false,
          method: false,
          key: { type: "Literal", value: k },
          value: jsonToEstree(v),
        })),
    };
  }
  return { type: "Identifier", name: "undefined" };
}

function compiledAttribute(name: string, value: unknown): MdxJsxAttribute {
  return {
    type: "mdxJsxAttribute",
    name,
    value: {
      type: "mdxJsxAttributeValueExpression",
      value: JSON.stringify(value),
      data: {
        estree: {
          type: "Program",
          sourceType: "module",
          body: [{ type: "ExpressionStatement", expression: jsonToEstree(value) }],
        },
      },
    },
  };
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
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "blockquote") {
        transformAlert(node);
      }
      if (node.children) {
        for (const child of node.children) walk(child);
      }
    };
    walk(tree);
  };
}

/** The `<Icon>` attributes authors may set; the server adds `body`. */
const ICON_ATTRIBUTES = new Set(["name", "tone", "spin"]);

/**
 * Rehype plugin that transforms `<FileTree>` Markdown lists into `entries` and extracts
 * `<Panel label="...">` names into `labels` on `<Columns>`, aligned with `yapparatus`.
 */
function rehypeComponents() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (
        (node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") &&
        node.name === "Icon"
      ) {
        const name = literalAttribute(node, "name")?.trim().toLowerCase();
        const body = name ? lucideIcons().body(name) : undefined;
        // Keep only literal `name`/`tone`/`spin`, so only server-resolved Lucide paths reach the browser.
        const attributes = (node.attributes ?? []).filter(
          (a) =>
            a.type === "mdxJsxAttribute" &&
            ICON_ATTRIBUTES.has(a.name) &&
            (a.value === null || typeof a.value === "string"),
        );
        if (body) attributes.push(compiledAttribute("body", body));
        node.attributes = attributes;
        return;
      }
      if (node.type === "mdxJsxFlowElement") {
        if (node.name === "FileTree") {
          const content = (node.children ?? []).filter(
            (c) => !(c.type === "text" && !(c.value ?? "").trim()),
          );
          const list = content[0];
          if (content.length === 1 && list?.type === "element" && list.tagName === "ul") {
            node.children = [];
            node.attributes = [
              ...(node.attributes ?? []),
              compiledAttribute("entries", listEntries(list)),
            ];
          }
          return;
        }
        if (node.name === "Columns") {
          const labels: string[] = [];
          for (const child of node.children ?? []) {
            if (child.type !== "mdxJsxFlowElement" || child.name !== "Panel") continue;
            const label = literalAttribute(child, "label");
            if (label?.trim() && !labels.includes(label)) {
              labels.push(label);
            }
          }
          node.attributes = [...(node.attributes ?? []), compiledAttribute("labels", labels)];
        }
      }
      if (node.children) {
        for (const child of node.children) walk(child);
      }
    };

    walk(tree);
  };
}

function blockCacheKey(index: number, source: string): string {
  const digest = createHash("sha1").update(source).digest("hex").slice(0, 10);
  return `${index}:${digest}`;
}

export async function compileBlock(
  source: string,
  index: number,
  opts?: { plainMarkdownOnly?: boolean },
): Promise<CompiledBlock> {
  const key = blockCacheKey(index, source);
  if (!opts?.plainMarkdownOnly) {
    try {
      const file = await compile(source, {
        outputFormat: "function-body",
        format: "mdx",
        remarkPlugins,
        rehypePlugins: [rehypeComponents, rehypeAlerts, rehypeMath, rehypeShiki],
        development: false,
      });
      return { key, index, source, code: String(file), format: "mdx" };
    } catch {
      // Resilient fallback: retry only this block as plain Markdown so unescaped `<T>` / `{a}` never break the message.
    }
  }

  const file = await compile(source, {
    outputFormat: "function-body",
    format: "md",
    remarkPlugins,
    rehypePlugins: [rehypeAlerts, rehypeMath, rehypeShiki],
    development: false,
  });
  return { key, index, source, code: String(file), format: "md" };
}

export async function compileMarkdownBlocks(
  markdown: string,
  cache: Map<string, CompiledBlock>,
  settledOnly: boolean,
): Promise<CompiledBlock[]> {
  const rawBlocks = splitMarkdownBlocks(markdown);
  const count = settledOnly ? Math.max(0, rawBlocks.length - 1) : rawBlocks.length;
  const compiled: CompiledBlock[] = [];

  for (let i = 0; i < count; i += 1) {
    const source = rawBlocks[i];
    const key = blockCacheKey(i, source);
    let block = cache.get(key);
    if (!block) {
      block = await compileBlock(source, i);
      cache.set(key, block);
    }
    compiled.push(block);
  }

  return compiled;
}

/** Compile arbitrary disk Markdown/MDX files strictly as plain Markdown (no JSX/JS execution). */
export async function compilePlainMarkdownBlocks(markdown: string): Promise<CompiledBlock[]> {
  const rawBlocks = splitMarkdownBlocks(markdown);
  return Promise.all(
    rawBlocks.map((source, i) => compileBlock(source, i, { plainMarkdownOnly: true })),
  );
}
