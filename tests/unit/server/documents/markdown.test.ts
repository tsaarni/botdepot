/** Unit tests for Markdown block trees: components, Shiki code blocks, math, and that agent text never becomes code. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Components, toJsxRuntime } from "hast-util-to-jsx-runtime";
import { createElement, type ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { FileTreeEntry } from "../../../../src/document/page-module.ts";
import type { Playable } from "../../../../src/figure/recording.ts";
import type { CompiledBlock, DrawnFigure, MarkdownNode } from "../../../../src/protocol/ws-ui.ts";
import { splitMarkdownBlocks } from "../../../../src/server/documents/blocks.ts";
import {
  compileBlock,
  compileMarkdownBlocks,
  compileMarkdownFile,
} from "../../../../src/server/documents/markdown.ts";

/** Render a block's tree as the browser does, with `components` for its tags. */
function render(
  block: CompiledBlock | undefined,
  components: Record<string, unknown> = {},
): string {
  if (!block) return "";
  const tree = block.tree as Parameters<typeof toJsxRuntime>[0];
  const content = toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    components: components as Partial<Components>,
  });
  return renderToStaticMarkup(content);
}

let capturedEntries: FileTreeEntry[] | undefined;
let capturedLabels: string[] | undefined;
let capturedLang: string | undefined;
let excerptProps: Record<string, unknown> | undefined;

function StubExcerpt(props: Record<string, unknown>) {
  excerptProps = props;
  return null;
}

let diagramProps: Record<string, unknown> | undefined;

function resetStubs() {
  excerptProps = undefined;
  diagramProps = undefined;
}

function StubDiagram(props: Record<string, unknown>) {
  diagramProps = props;
  return null;
}

function StubFileTree({ entries }: { entries?: string }) {
  capturedEntries = entries ? (JSON.parse(entries) as FileTreeEntry[]) : undefined;
  return null;
}

function StubColumns({ labels, children }: { labels?: string; children?: ReactNode }) {
  capturedLabels = labels ? (JSON.parse(labels) as string[]) : undefined;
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

  capturedEntries = undefined;
  render(block, { FileTree: StubFileTree });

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

  capturedLabels = undefined;
  capturedEntries = undefined;
  capturedLang = undefined;

  render(block, { Columns: StubColumns, Panel: StubPanel, FileTree: StubFileTree, pre: StubPre });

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
  capturedLabels = undefined;
  render(colsBlock, { Columns: StubColumns, Panel: StubPanel });
  assert.deepEqual(capturedLabels, ["Before", "After"]);

  const alertBlock = await compileBlock("> [!WARNING]\n> Back up first.\n", 0);
  const alertHtml = render(alertBlock);
  assert.match(alertHtml, /<blockquote data-alert="warning">/);
  assert.doesNotMatch(alertHtml, /\[!WARNING\]/);
  assert.match(alertHtml, /Back up first\./);
});

function StubIcon({ body, name }: { body?: string; name?: string }) {
  return createElement("i", { "data-name": name, "data-body": body ?? "" });
}

test("Icon resolves a Lucide body on the server and ignores an author-supplied body", async () => {
  const source =
    '<Icon name="shield-question" /> and <Icon name="nope-icon" body="<script>" /> and ' +
    "<Icon name=\"spread\" {...{ body: '<script>' }} />";
  const compiled = await compileBlock(source, 0);
  const html = render(compiled, { Icon: StubIcon });
  assert.match(html, /data-name="shield-question" data-body="[^"]+"/);
  assert.match(html, /data-name="nope-icon" data-body=""/);
  assert.match(html, /data-name="spread" data-body=""/);
  assert.doesNotMatch(html, /script/);
});

function StubBadge({
  tone,
  dot,
  children,
}: {
  tone?: string;
  dot?: unknown;
  children?: ReactNode;
}) {
  return createElement("b", { "data-tone": tone, "data-dot": String(dot) }, children);
}

test("Badge keeps its label inline, in text and in a table cell", async () => {
  const source =
    'Unit <Badge tone="success">ok</Badge>.\n\n| Job |\n|---|\n| <Badge tone="accent" dot>Up</Badge> |';
  const [text, table] = await Promise.all(source.split("\n\n").map((s) => compileBlock(s, 0)));
  assert.match(
    render(text, { Badge: StubBadge }),
    /<p>Unit <b data-tone="success" data-dot="undefined">ok<\/b>\.<\/p>/,
  );
  assert.match(
    render(table, { Badge: StubBadge }),
    /<td><b data-tone="accent" data-dot="true">Up<\/b><\/td>/,
  );
});

test("Math compiles to MathML inline and as a display block, and prices stay text", async () => {
  const source = "Area $\\pi r^2$ costs $5 and $10, or $5-$10, and $$x^2$$.";
  const inline = await compileBlock(source, 0);
  const inlineHtml = render(inline);
  assert.equal(inlineHtml.match(/<math>/g)?.length, 2);
  assert.match(inlineHtml, /<math><mrow>.*π.*<\/math>/);
  assert.match(inlineHtml, /costs \$5 and \$10, or \$5-\$10, and <math>/);
  assert.doesNotMatch(inlineHtml, /<code/);

  for (const plain of [false, true]) {
    const source = "$$\n\\frac{a}{b}\n$$";
    const display = plain
      ? (await compileMarkdownFile(source, "md")).blocks[0]
      : await compileBlock(source, 0);
    const html = render(display);
    assert.match(html, /^<math display="block" class="tml-display"[^>]*><mfrac>/);
    assert.doesNotMatch(html, /<pre/);
  }
});

/** Render a compiled block and return the props its `<Diagram>` got. */
function diagramPropsOf(block: CompiledBlock | undefined): Record<string, unknown> | undefined {
  diagramProps = undefined;
  render(block, { Diagram: StubDiagram });
  return diagramProps;
}

test("Agent text never becomes code or raw HTML; components keep literal attributes", async () => {
  const source = [
    'import x from "y"',
    "",
    'Text {fetch("/api/settings")} <iframe srcDoc="<script>1</script>">kept</iframe>',
    "",
    '<img src="x" onError={() => alert(1)} />',
    "",
    '<Excerpt path="a.ts" lines={evil()} {...spread} highlight="2" />',
    "",
    '<Diagram id="d" drawn="forged" source={{"nodes": {"b": "B"}}}>',
    "```json",
    '{"nodes": {"a": "A"}}',
    "```",
    "</Diagram>",
  ].join("\n");
  for (const blocks of [
    await Promise.all(splitMarkdownBlocks(source).map((b, i) => compileBlock(b, i))),
    (await compileMarkdownFile(source, "mdx")).blocks,
  ]) {
    resetStubs();
    const html = blocks
      .map((b) => render(b, { Excerpt: StubExcerpt, Diagram: StubDiagram }))
      .join("")
      .replace(/ data-lines="[^"]*"/g, "");
    assert.match(html, /<p>import x from &quot;y&quot;<\/p>/);
    assert.match(html, /<p>Text {fetch\(&quot;\/api\/settings&quot;\)} kept<\/p>/);
    assert.doesNotMatch(html, /<img|<iframe|srcdoc|onerror|alert/i);
    const { "data-lines": _lines, ...excerpt } = excerptProps ?? {};
    assert.deepEqual(excerpt, { path: "a.ts", highlight: "2" });
    assert.equal(diagramProps?.id, "d");
    assert.notEqual(diagramProps?.drawn, "forged");
  }
  const drawn = diagramProps?.drawn as { compiled: { svg: string }; diagnostics: unknown[] };
  assert.deepEqual(drawn.diagnostics, []);
  assert.match(drawn.compiled.svg, /data-id="a"/);
});

test("An .mdx file reports a diagram that fails and names an untitled one", async () => {
  const { blocks } = await compileMarkdownFile(
    [
      '<Diagram id="bad">',
      "```json",
      '{"nodes": 1}',
      "```",
      "</Diagram>",
      "",
      "<Diagram>",
      "```json",
      '{"nodes": {"a": "}"},',
      "",
      ' "edges": [], "steps": [{"focus": "a", "text": "The `a` node."}]}',
      "```",
      "</Diagram>",
    ].join("\n"),
    "mdx",
  );
  type Drawn = { compiled: unknown; diagnostics: { severity: string }[] };
  const [bad, untitled] = blocks.map(diagramPropsOf);
  assert.equal((bad?.drawn as Drawn | undefined)?.compiled, null);
  assert.equal((bad?.drawn as Drawn | undefined)?.diagnostics[0]?.severity, "error");
  assert.equal(untitled?.id, "diagram");
  assert.ok((untitled?.drawn as Drawn | undefined)?.compiled);
  // The fence becomes the drawing and leaves the tag; each step's text is a Markdown tree.
  const diagram = blocks[1]?.tree.children?.find((c) => c.tagName === "Diagram");
  assert.deepEqual(diagram?.children ?? [], []);
  const compiled = (untitled?.drawn as Drawn | undefined)?.compiled as {
    steps: { tree: MarkdownNode }[];
  };
  assert.match(JSON.stringify(compiled.steps[0]?.tree), /"tagName":"code"/);
});

test("A js block makes a figure an animation in an .mdx file, with or without a diagram", async () => {
  const source = [
    '<Diagram id="a">',
    "",
    "```json",
    '{"nodes": {"x": "X"}}',
    "```",
    "",
    "```js",
    'step("Go", () => icon("lock"));',
    "```",
    "",
    "</Diagram>",
  ].join("\n");
  const drawnIn = async (text: string) =>
    diagramPropsOf((await compileMarkdownFile(text, "mdx")).blocks[0])?.drawn as DrawnFigure;
  const { animation, compiled, diagnostics } = await drawnIn(source);
  assert.match(animation?.script ?? "", /^step\("Go"/);
  assert.ok(animation);
  const { stage, texts } = animation.playable as Playable;
  // The server draws the diagram and what the step adds, so that a browser makes no markup.
  assert.match(stage, /data-id="x".*data-item="[^"]*\/icon-1".*<rect/s);
  assert.match(JSON.stringify(Object.values(texts)), /"value":"Go"/);
  assert.match((compiled as { svg: string }).svg, /data-id="x"/);
  assert.deepEqual(diagnostics, []);

  const alone = await drawnIn(source.replace(/```json[\s\S]*?```/, ""));
  assert.equal(alone.compiled, null);
  assert.ok(alone.animation);

  const twice = await drawnIn(
    source.replace('{"x": "X"}', '{"x": "X"}, "steps": [{"focus": "x", "text": "X"}]'),
  );
  assert.deepEqual([twice.animation, twice.diagnostics[0]?.code], [undefined, "ANIMATION_STEPS"]);
});

test("A message compiles whole, reusing unchanged blocks, and shrinks when blocks join", async () => {
  const first = await compileMarkdownBlocks("- one\n\nmo", []);
  assert.deepEqual(
    first.map((b) => b.source),
    ["- one", "mo"],
  );
  // The list kept its index and content, so it is reused; the growing block is compiled again.
  const [list, more] = await compileMarkdownBlocks("- one\n\nmore", first);
  assert.equal(list, first[0]);
  assert.equal(more?.source, "more");
  // The indented line makes `more` part of the list item: one block instead of two.
  assert.equal((await compileMarkdownBlocks("- one\n\n  more", first)).length, 1);
});

test("Links and images keep only safe URLs", async () => {
  const block = await compileBlock(
    "[a](javascript:alert(1)) [b](https://x.test) [c](src/a.ts#L2) [d](artifact:x) ![e](data:text/html,1)",
    0,
  );
  const html = render(block);
  assert.doesNotMatch(html, /javascript:|data:/);
  assert.match(html, /href="https:\/\/x.test"/);
  assert.match(html, /href="src\/a.ts#L2"/);
  assert.match(html, /href="artifact:x"/);
});

test("frontmatter gives a file its title and is not shown", async () => {
  const file = await compileMarkdownFile("---\ntitle: Orders\n---\n\n# Hello\n", "mdx");
  assert.equal(file.title, "Orders");
  assert.deepEqual(file.lines, [5]);
  assert.doesNotMatch(file.blocks.map((b) => render(b)).join(""), /title/);
  // Two thematic breaks around text are no frontmatter.
  const text = await compileMarkdownFile("---\nJust text\n---\n", "md");
  assert.match(text.blocks.map((b) => render(b)).join(""), /Just text/);
});
