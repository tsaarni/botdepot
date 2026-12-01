/** Unit tests for guide files: frontmatter parsing and the guides shipped in `src/server/guides/`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getGuide, listGuides, orientationPrompt, parseGuide } from "../../../src/server/guides.ts";

test("parseGuide splits frontmatter fields from the Markdown body", () => {
  const guide = parseGuide(
    "demo",
    "---\ntitle: Demo Guide\nsummary: Shows how: colons stay in values.\n---\n\n# Demo\n\nBody.\n",
  );
  assert.deepEqual(guide, {
    topic: "demo",
    title: "Demo Guide",
    summary: "Shows how: colons stay in values.",
    content: "# Demo\n\nBody.",
  });
});

test("parseGuide rejects a file without frontmatter or required fields", () => {
  assert.throws(() => parseGuide("demo", "# Demo\n"), /no frontmatter/);
  assert.throws(() => parseGuide("demo", "---\ntitle: Demo\n---\nBody\n"), /"title" and "summary"/);
});

test("the shipped guides load by file name, without their frontmatter", () => {
  assert.deepEqual(
    listGuides().map((g) => g.topic),
    ["diagram", "diagram-sequences", "diagram-structures", "diagram-trees", "mdx"],
  );
  const mdx = getGuide(" MDX ");
  assert.ok(mdx);
  assert.equal(mdx.title, "MDX Response Components");
  assert.ok(mdx.content.startsWith("# MDX in BotDepot"));
  assert.doesNotMatch(mdx.content, /^---/);
  assert.equal(getGuide("missing"), null);
});

test("the orientation names MCP tools or botdepot commands, and the guides name neither", () => {
  const mcp = orientationPrompt("mcp");
  const cli = orientationPrompt("cli");
  assert.match(mcp, /illustrate/);
  assert.match(cli, /illustrate/);
  assert.match(mcp, /file viewer/i);
  assert.match(cli, /file viewer/i);
  assert.match(mcp, /mdx/);
  assert.match(cli, /mdx/);
  assert.match(mcp, /draw_diagram/);
  assert.doesNotMatch(mcp, /botdepot submit/);
  assert.match(cli, /botdepot submit diagram <id>/);
  assert.match(cli, /botdepot guide diagram/);
  assert.doesNotMatch(cli, /draw_diagram|get_guide/);
  for (const { topic, summary } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    assert.doesNotMatch(`${summary}\n${guide.content}`, /draw_diagram|get_guide|botdepot submit/);
  }
});
