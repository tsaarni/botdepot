/** Unit tests for checking documents. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import { markdownBlocks } from "../../../../src/server/documents/blocks.ts";
import { checkDocument } from "../../../../src/server/documents/document-check.ts";
import { compileMarkdownFile } from "../../../../src/server/documents/markdown.ts";

let dir = "";
before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-doc-"));
  mkdirSync(path.join(dir, "docs/dir.png"), { recursive: true });
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src/a.ts"), "one\ntwo\nthree\n");
  writeFileSync(path.join(dir, "docs/shot.png"), "png");
  writeFileSync(path.join(dir, "docs/other.md"), "# Other\n\n## Second part\n");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const write = (name: string, lines: string[]) =>
  writeFileSync(path.join(dir, name), `${lines.join("\n")}\n`);

const context = () => ({
  sessionId: "s1",
  provider: new LocalFileProvider(dir),
});

const FLOW = [
  '<Diagram id="flow">',
  "```json",
  '{"nodes": {"a": "A", "b": "B"}, "grid": ["a b"], "edges": ["a -> b"]}',
  "```",
  "</Diagram>",
];

describe("markdownBlocks", () => {
  it("gives each block the line it starts on, past lists, fences, and tags", () => {
    const text = [
      "# Title", // 1
      "",
      "",
      "- one", // 4
      "",
      "",
      "- two", // 7
      "",
      "```ts", // 9
      "",
      "```",
      "Text before a tag", // 12
      "<FileTree>", // 13
      "",
      "- a",
      "",
      "</FileTree>",
      "", // 18
      "End", // 19
    ].join("\n");
    const lines = text.split("\n");
    const blocks = markdownBlocks(text);
    for (const { source, line } of blocks) {
      const own = source.split("\n");
      assert.deepEqual(lines.slice(line - 1, line - 1 + own.length), own);
    }
    assert.deepEqual(
      blocks.map((b) => b.line),
      [1, 4, 9, 13, 19],
    );
  });
});

describe("markdownBlocks in tags", () => {
  it("keeps a component whole when a fence in it shows its closing tag", () => {
    const tag = ["<Columns>", "", "```mdx", "</Columns>", "```", "", "</Columns>"].join("\n");
    assert.deepEqual(
      markdownBlocks(`${tag}\n\nEnd`).map((b) => b.source),
      [tag, "End"],
    );
  });
});

describe("compileMarkdownFile", () => {
  it("marks what a reader can quote with source lines and keeps keys when blocks move", async () => {
    const { blocks } = await compileMarkdownFile("# T\n\n- a\n- b\n\nLast\nline", "mdx");
    const lines = [...JSON.stringify(blocks.map((b) => b.tree)).matchAll(/"dataLines":"([^"]+)"/g)];
    assert.deepEqual(
      lines.map((m) => m[1]),
      ["1-1", "3-3", "4-4", "6-7"],
    );
    const moved = await compileMarkdownFile("New\n\n# T\n\n- a\n- b\n\nLast\nline", "mdx");
    assert.deepEqual(
      moved.blocks.slice(1).map((b) => b.key),
      blocks.map((b) => b.key),
    );
  });
});

describe("checkDocument", () => {
  it("reports an animation's syntax error by script line, a wrong block, and a repeated id", async () => {
    write("docs/moving.mdx", [
      '<Diagram id="one">',
      "",
      "```js",
      "const ok = 1;",
      "step('x', () => {;",
      "```",
      "",
      "</Diagram>",
      "",
      '<Diagram id="one">',
      "",
      "```yaml",
      "a: 1",
      "```",
      "",
      "</Diagram>",
      "",
      "[jump](#one)",
    ]);
    const { diagnostics } = await checkDocument(context(), "docs/moving.mdx");
    assert.deepEqual(
      diagnostics.map((d) => [d.line, d.code]),
      [
        [1, "ANIMATION_SCRIPT"],
        [10, "DUPLICATE_ID"],
        [10, "BLOCK_LANGUAGE"],
      ],
    );
  });

  it("accepts a document whose targets all exist, relative to its own directory", async () => {
    write("docs/good.mdx", [
      "# Good",
      "",
      "[code](../src/a.ts#L1-L3), [dir](../src), [part](other.md#second-part), [web](https://x.test/y)",
      "",
      "[here](#good), [figure](#flow), [node](#flow--a), [edge](#flow--a->b), [ui](#ui:dock)",
      "",
      "![shot](shot.png)",
      "",
      '<Excerpt path="../src/a.ts" lines="2-3" />',
      "",
      ...FLOW,
      "",
      "[spaces](a%20b.md)",
      "",
    ]);
    write("docs/a b.md", ["# A"]);
    const report = await checkDocument(context(), "docs/good.mdx");
    assert.deepEqual(report.diagnostics, []);
  });

  it("reports ranges that show nothing, links that do not resolve, and diagrams without JSON", async () => {
    write("docs/odd.mdx", [
      "[zero](../src/a.ts#L0) and [back](../src/a.ts#L3-L1)", // 1
      "",
      '<Excerpt path="../src" lines="1-2" />', // 3
      "",
      '<Excerpt path="../src/a.ts" lines="3-1" />', // 5
      "",
      "[commit](?rev=abc) and ![anchor](#odd)", // 7
      "",
      '<Diagram id="known" />', // 9
      "",
      "<Diagram>", // 11
      "",
      '{"nodes": 1}',
      "",
      "</Diagram>",
      "",
      "<Excerpt /> <Excerpt path /> ![dir](dir.png)", // 17
    ]);
    const { diagnostics } = await checkDocument(context(), "docs/odd.mdx");
    assert.deepEqual(
      diagnostics.map((d) => `${d.line} ${d.severity} ${d.code}`),
      [
        "1 error LINK",
        "1 error LINK",
        "3 error EXCERPT",
        "5 error EXCERPT",
        "7 error LINK",
        "7 error IMAGE",
        "9 error NO_DIAGRAM",
        "11 error NO_BLOCK",
        "17 error EXCERPT",
        "17 error EXCERPT",
        "17 error IMAGE",
      ],
    );
    assert.equal(diagnostics.at(-1)?.message, "This is a directory.");
    assert.match(diagnostics.find((d) => d.code === "NO_BLOCK")?.message ?? "", /```json block/);
  });

  it("reports each problem on its line", async () => {
    write("docs/bad.mdx", [
      "# Bad", // 1
      "",
      "[gone](gone.ts) and [short](../src/a.ts#L9)", // 3
      "",
      "[x](#nowhere), [y](gone.md#nowhere), [z](#absent--c), [first](#bad), [second](#bad-1)", // 5
      "",
      "![no](no.png) ![type](../src/a.ts) ![id](artifact:lost)", // 7
      "",
      '<Excerpt path="src/a.ts" />', // 9
      "",
      '<Diagram id="bad">', // 11
      "```json",
      '{"nodes": 1}',
      "```",
      "</Diagram>",
      "",
      '<Diagram id="lost" />', // 17
      "",
      "A list of <Thing /> items", // 19
      "",
      "Call", // 21
      "Vec<T> here", // 22
      "",
      ...FLOW, // 24
      "",
      ...FLOW, // 30
    ]);
    const { diagnostics } = await checkDocument(context(), "docs/bad.mdx");
    const found = diagnostics.map((d) => `${d.line} ${d.severity} ${d.code}`);
    assert.deepEqual(found.slice(0, 10), [
      "3 error LINK",
      "3 error LINK",
      "5 error LINK",
      "5 error LINK",
      "5 error LINK",
      "5 error LINK",
      "7 error IMAGE",
      "7 error IMAGE",
      "7 error IMAGE",
      "9 error EXCERPT",
    ]);
    // One heading "Bad" has no second.
    assert.ok(diagnostics.some((d) => d.subject === 'link "#bad-1"'));
    assert.ok(!diagnostics.some((d) => d.subject === 'link "#bad"'));
    assert.ok(diagnostics.some((d) => d.line === 11 && d.subject === 'diagram "bad"'));
    assert.deepEqual(found.slice(-4), [
      "17 error NO_DIAGRAM",
      "19 warning UNKNOWN_TAG",
      "21 error TAG_NOT_CLOSED",
      "30 error DUPLICATE_ID",
    ]);
  });

  it("refuses files that are not documents", async () => {
    await assert.rejects(checkDocument(context(), "src/a.ts"), /not a document/);
  });
});
