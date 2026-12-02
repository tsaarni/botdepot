/** Unit tests for the prompt files shipped in `src/server/prompts/` and their rendering. */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { getGuide, listGuides } from "../../../src/server/guides.ts";
import { orientationPrompt, PROMPTS_DIR, renderPrompt } from "../../../src/server/prompts.ts";

test("every shipped prompt renders once its slots are filled", () => {
  for (const name of readdirSync(PROMPTS_DIR).map((n) => path.basename(n, ".md"))) {
    const text = renderPrompt(name, { tools: "TOOLS" });
    assert.doesNotMatch(text, /\{\{\w+\}\}/, `${name} leaves a slot unfilled`);
  }
});

test("a prompt slot without a value and an unknown prompt throw", () => {
  assert.throws(() => renderPrompt("orientation"), /no value for \{\{tools\}\}/);
  assert.throws(() => renderPrompt("no-such-prompt"), /No prompt "no-such-prompt"/);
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
  for (const component of ["<Excerpt", "<FileTree>", "<Columns>", "[!WARNING]", "<Icon", "$$"]) {
    assert.ok(mcp.includes(component), `mcp orientation names ${component}`);
    assert.ok(cli.includes(component), `cli orientation names ${component}`);
  }
  assert.match(mcp, /manual/);
  assert.match(cli, /manual/);
  assert.match(mcp, /#ui:<spot>/);
  assert.match(cli, /#ui:<spot>/);
  assert.match(mcp, /submit_artifact_source/);
  assert.match(mcp, /submit_artifact_file/);
  assert.doesNotMatch(mcp, /botdepot submit/);
  assert.match(cli, /botdepot submit <id> --kind diagram/);
  assert.match(cli, /botdepot submit <id> <path>/);
  assert.match(cli, /botdepot guide diagram/);
  assert.doesNotMatch(cli, /submit_artifact|get_guide/);
  for (const { topic, summary } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    assert.doesNotMatch(
      `${summary}\n${guide.content}`,
      /submit_artifact|get_guide|botdepot submit/,
    );
  }
});
