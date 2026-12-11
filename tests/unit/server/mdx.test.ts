/** Unit tests for MDX compilation of `<FileTree>`, `<Columns>` / `<Panel>`, and nested Shiki code blocks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runSync } from "@mdx-js/mdx";
import { createElement, type ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { FileTreeEntry } from "../../../src/document/page-module.ts";
import {
  compileBlock,
  compileFileMarkdownBlocks,
  splitMarkdownBlocks,
} from "../../../src/server/mdx.ts";

let capturedEntries: FileTreeEntry[] | undefined;
let capturedLabels: string[] | undefined;
let capturedLang: string | undefined;
let excerptProps: Record<string, unknown> | undefined;

function StubExcerpt(props: Record<string, unknown>) {
  excerptProps = props;
  return null;
}

let diagramProps: Record<string, unknown> | undefined;

function StubDiagram(props: Record<string, unknown>) {
  diagramProps = props;
  return null;
}

function StubFileTree({ entries }: { entries?: FileTreeEntry[] }) {
  capturedEntries = entries;
  return null;
}

function StubColumns({ labels, children }: { labels?: string[]; children?: ReactNode }) {
  capturedLabels = labels;
  return createElement("div", null, children);
}

function StubPanel({ children }: { label: string; children?: ReactNode }) {
  return createElement("section", null, children);
}

function StubPre(props: Record<string, unknown>) {
  capturedLang = props["data-language"] as string | undefined;
  return createElement("pre");
}

test("FileTree compiles a Markdown list into structured entries", async () => {
  const source = [
    "<FileTree>",
    "",
    "- src/",
    "  - **index.ts** the entry point",
    "  - lib",
    "    - util.ts",
    "  - …",
    "- package.json",
    "",
    "</FileTree>",
  ].join("\n");

  assert.deepEqual(splitMarkdownBlocks(source), [source]);

  const block = await compileBlock(source, 0);
  assert.equal(block.format, "mdx");

  capturedEntries = undefined;
  const { default: Content } = runSync(block.code, { ...jsxRuntime, baseUrl: import.meta.url });
  renderToStaticMarkup(createElement(Content, { components: { FileTree: StubFileTree } }));

  assert.deepEqual(capturedEntries, [
    {
      name: "src",
      kind: "directory",
      children: [
        { name: "index.ts", kind: "file", comment: "the entry point", highlight: true },
        { name: "lib", kind: "directory", children: [{ name: "util.ts", kind: "file" }] },
        { name: "…", kind: "more" },
      ],
    },
    { name: "package.json", kind: "file" },
  ]);
});

test("Columns preserves nested Shiki code blocks and FileTree", async () => {
  const source = [
    "<Columns>",
    '<Panel label="pnpm">',
    "",
    "```sh",
    "pnpm add botdepot",
    "```",
    "",
    "</Panel>",
    '<Panel label="npm">',
    "",
    "<FileTree>",
    "",
    "- node_modules/",
    "- package.json",
    "",
    "</FileTree>",
    "",
    "</Panel>",
    "</Columns>",
  ].join("\n");

  assert.deepEqual(splitMarkdownBlocks(source), [source]);

  const block = await compileBlock(source, 0);
  assert.equal(block.format, "mdx");

  capturedLabels = undefined;
  capturedEntries = undefined;
  capturedLang = undefined;

  const { default: Content } = runSync(block.code, { ...jsxRuntime, baseUrl: import.meta.url });
  renderToStaticMarkup(
    createElement(Content, {
      components: {
        Columns: StubColumns,
        Panel: StubPanel,
        FileTree: StubFileTree,
        pre: StubPre,
      },
    }),
  );

  assert.deepEqual(capturedLabels, ["pnpm", "npm"]);
  assert.equal(capturedLang, "bash");
  assert.deepEqual(capturedEntries, [
    { name: "node_modules", kind: "directory" },
    { name: "package.json", kind: "file" },
  ]);
});

test("Columns extracts Panel labels and GitHub alerts set data-alert on blockquotes", async () => {
  const cols = [
    "<Columns>",
    '<Panel label="Before">',
    "",
    "Old flow.",
    "",
    "</Panel>",
    '<Panel label="After">',
    "",
    "New flow.",
    "",
    "</Panel>",
    "</Columns>",
  ].join("\n");

  const colsBlock = await compileBlock(cols, 0);
  assert.equal(colsBlock.format, "mdx");
  capturedLabels = undefined;
  const { default: ColsContent } = runSync(colsBlock.code, {
    ...jsxRuntime,
    baseUrl: import.meta.url,
  });
  renderToStaticMarkup(
    createElement(ColsContent, { components: { Columns: StubColumns, Panel: StubPanel } }),
  );
  assert.deepEqual(capturedLabels, ["Before", "After"]);

  const alertBlock = await compileBlock("> [!WARNING]\n> Back up first.\n", 0);
  assert.match(alertBlock.code, /"data-alert": "warning"/);
  assert.doesNotMatch(alertBlock.code, /\[!WARNING\]/);
  assert.match(alertBlock.code, /Back up first\./);
});

function StubIcon({ body, name }: { body?: string; name?: string }) {
  return createElement("i", { "data-name": name, "data-body": body ?? "" });
}

test("Icon resolves a Lucide body on the server and ignores an author-supplied body", async () => {
  const source =
    '<Icon name="shield-question" /> and <Icon name="nope-icon" body="<script>" /> and ' +
    "<Icon name=\"spread\" {...{ body: '<script>' }} />";
  const compiled = await compileBlock(source, 0);
  assert.equal(compiled.format, "mdx");
  const { default: Content } = runSync(compiled.code, { ...jsxRuntime, baseUrl: import.meta.url });
  const html = renderToStaticMarkup(createElement(Content, { components: { Icon: StubIcon } }));
  assert.match(html, /data-name="shield-question" data-body="[^"]+"/);
  assert.match(html, /data-name="nope-icon" data-body=""/);
  assert.match(html, /data-name="spread" data-body=""/);
  assert.doesNotMatch(html, /script/);
});

test("Math compiles to MathML inline and as a display block, and prices stay text", async () => {
  const source = "Area $\\pi r^2$ costs $5 and $10, or $5-$10, and $$x^2$$.";
  const inline = await compileBlock(source, 0);
  const { default: Inline } = runSync(inline.code, { ...jsxRuntime, baseUrl: import.meta.url });
  const inlineHtml = renderToStaticMarkup(createElement(Inline));
  assert.equal(inlineHtml.match(/<math>/g)?.length, 2);
  assert.match(inlineHtml, /<math><mrow>.*π.*<\/math>/);
  assert.match(inlineHtml, /costs \$5 and \$10, or \$5-\$10, and <math>/);
  assert.doesNotMatch(inlineHtml, /<code/);

  for (const format of ["mdx", "md"] as const) {
    const display = await compileBlock("$$\n\\frac{a}{b}\n$$", 0, {
      plainMarkdownOnly: format === "md",
    });
    assert.equal(display.format, format);
    const { default: Display } = runSync(display.code, { ...jsxRuntime, baseUrl: import.meta.url });
    const html = renderToStaticMarkup(createElement(Display));
    assert.match(html, /^<math display="block" class="tml-display"[^>]*><mfrac>/);
    assert.doesNotMatch(html, /<pre/);
  }
});

/** Render a compiled block and return the props its `<Diagram>` got. */
function diagramPropsOf(block: { code: string } | undefined): Record<string, unknown> | undefined {
  diagramProps = undefined;
  const { default: Content } = runSync(block?.code ?? "", {
    ...jsxRuntime,
    baseUrl: import.meta.url,
  });
  renderToStaticMarkup(createElement(Content, { components: { Diagram: StubDiagram } }));
  return diagramProps;
}

test("File MDX keeps components with literal attributes and drops code and raw HTML", async () => {
  const source = [
    'import x from "y"',
    "export const leak = 1",
    "",
    'Text {alert(1)} <iframe srcDoc="<script>1</script>">kept</iframe>',
    "",
    '<Excerpt path="a.ts" lines={evil()} {...spread} highlight="2" />',
    "",
    '<Diagram id="d" drawn="forged" draw={(d) => { d.box("A") }} />',
  ].join("\n");
  const blocks = await compileFileMarkdownBlocks(source, "mdx");
  const code = blocks.map((b) => b.code).join("\n");
  assert.ok(blocks.every((b) => b.format === "mdx"));
  assert.doesNotMatch(code, /alert|evil|spread|iframe|srcDoc|leak|from "y"|forged|d\.box/);

  const html = blocks
    .map((b) => {
      const { default: Content } = runSync(b.code, { ...jsxRuntime, baseUrl: import.meta.url });
      return renderToStaticMarkup(
        createElement(Content, { components: { Excerpt: StubExcerpt, Diagram: StubDiagram } }),
      );
    })
    .join("");
  assert.match(html, /<p>Text {2}kept<\/p>/);
  assert.deepEqual(excerptProps, { path: "a.ts", highlight: "2" });
  assert.equal(diagramProps?.id, "d");
  const drawn = diagramProps?.drawn as { compiled: { nodes: unknown[] }; diagnostics: unknown[] };
  assert.deepEqual(drawn.diagnostics, []);
  assert.equal(drawn.compiled.nodes.length, 1);
});

test("File MDX draws in a sandbox without Node and stops a draw that loops", async () => {
  const blocks = await compileFileMarkdownBlocks(
    [
      '<Diagram id="escape" draw={(d) => { d.constructor.constructor("return process")() }} />',
      "",
      '<Diagram id="loop" draw={(d) => { for (;;) {} }} />',
      "",
      '<Diagram draw={(d) => { d.box("A") }} />',
    ].join("\n"),
    "mdx",
  );
  type Drawn = { compiled: unknown; diagnostics: { message: string }[] };
  const [escaped, loop, untitled] = blocks.map(diagramPropsOf);
  const message = (props?: Record<string, unknown>) =>
    (props?.drawn as Drawn | undefined)?.diagnostics[0]?.message;
  assert.match(message(escaped) ?? "", /^draw uses process, which it does not define/);
  assert.equal(message(loop), "draw did not finish in 1 second. Check its loops.");
  assert.equal(untitled?.id, "diagram");
  assert.ok((untitled?.drawn as Drawn | undefined)?.compiled);
});
