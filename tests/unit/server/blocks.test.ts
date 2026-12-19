/** Unit tests for the top-level Markdown block splitter. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitMarkdownBlocks } from "../../../src/server/blocks.ts";

/** The blocks' Markdown, without their end offsets. */
const sources = (md: string) => splitMarkdownBlocks(md).map((b) => b.source);

describe("splitMarkdownBlocks", () => {
  it("keeps fenced code blocks and multi-line JSX components intact", () => {
    const md = [
      "Intro paragraph.",
      "",
      "```ts",
      "const a = 1;",
      "",
      "const b = 2;",
      "```",
      "",
      '<Diagram id="flow" build>',
      '  <Step focus="a b">Step one.</Step>',
      "</Diagram>",
      "",
      "Closing line.",
    ].join("\n");

    const blocks = sources(md);
    assert.equal(blocks.length, 4);
    assert.equal(blocks[0], "Intro paragraph.");
    assert.ok(blocks[1]?.startsWith("```ts"));
    assert.ok(blocks[2]?.startsWith('<Diagram id="flow" build>'));
    assert.equal(blocks[3], "Closing line.");
  });

  it("keeps a component with a fence and a multi-line tag whole, not text like <Ctrl", () => {
    const diagram = [
      '<Diagram id="x"',
      '  caption="A > B">',
      "```json",
      '{"nodes": {"a": "A", "b": "it\'s B"},',
      "",
      ' "edges": ["a -> b"]}',
      "```",
      '  <Step focus="a">One.</Step>',
      "</Diagram>",
    ].join("\n");
    const inline = '<Icon name="check" /> Done.';
    const unclosed = "<Ctrl opens it";
    assert.deepEqual(
      sources(
        ["Intro.", "", diagram, "", inline, "Next line.", "", unclosed, "", "Last."].join("\n"),
      ),
      ["Intro.", diagram, `${inline}\nNext line.`, unclosed, "Last."],
    );
  });

  it("keeps $$ display math whole across blank lines", () => {
    const md = [
      "Before.",
      "",
      "$$",
      "a = b",
      "",
      "c = d",
      "$$",
      "",
      "Inline $$x$$ here.",
      "",
      "After.",
    ];
    assert.deepEqual(sources(md.join("\n")), [
      "Before.",
      "$$\na = b\n\nc = d\n$$",
      "Inline $$x$$ here.",
      "After.",
    ]);
  });

  it("keeps a list whole across blank lines inside its items", () => {
    const list = [
      "1. First item:",
      "",
      "   | a | b |",
      "   |---|---|",
      "   | 1 | 2 |",
      "",
      "   More about the first item.",
      "2. Second item.",
      "",
      "- Loose bullet.",
      "",
      "  ```ts",
      "  const a = 1;",
      "  ```",
    ].join("\n");

    assert.deepEqual(sources(["## Problems", list, "", "After the list."].join("\n")), [
      `## Problems\n${list}`,
      "After the list.",
    ]);
  });

  it("escapes quoted team chat frame tags outside code only", () => {
    const md = [
      'You got <botdepot-team-msg from="@a" to="@b"> and </Botdepot-Team-Msg>, not <botdepot-team-panel>.',
      "Inline `<botdepot-team-msg>` stays code.",
      "",
      "```xml",
      "<botdepot-team-msg>",
      "```",
    ].join("\n");
    assert.deepEqual(sources(md), [
      'You got &lt;botdepot-team-msg from="@a" to="@b"> and &lt;/Botdepot-Team-Msg>, not <botdepot-team-panel>.\nInline `<botdepot-team-msg>` stays code.',
      "```xml\n<botdepot-team-msg>\n```",
    ]);
  });

  it("gives where each block ends in the input, with CRLF and escaped tags", () => {
    const md = "Use <botdepot-team-msg>.\r\n\r\n```ts\r\nconst a = 1;\r\n\r\n```\r\n\r\nTail";
    const blocks = splitMarkdownBlocks(md);
    assert.deepEqual(
      blocks.map((b) => b.source),
      ["Use &lt;botdepot-team-msg>.", "```ts\nconst a = 1;\n\n```", "Tail"],
    );
    assert.deepEqual(
      blocks.map((b) => md.slice(0, b.end).trimEnd().split(/\r?\n/).at(-1)),
      ["Use <botdepot-team-msg>.", "```", "Tail"],
    );
    assert.equal(blocks.at(-1)?.end, md.length);
  });

  it("ends a component's block at its closing tag, after the text before it", () => {
    const md = "Intro.\n<Columns>\n\n<Panel>A</Panel>\n\n</Columns>\nAfter.";
    assert.deepEqual(
      splitMarkdownBlocks(md).map((b) => b.end),
      ["Intro.".length, md.indexOf("</Columns>") + "</Columns>".length, md.length],
    );
  });
});
