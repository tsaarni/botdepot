/** Unit tests for the prompt files shipped in `src/server/prompts/` and their rendering. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getGuide, listGuides } from "../../../src/server/guides.ts";
import { agentInstructions, groupChatIntro, renderTemplate } from "../../../src/server/prompts.ts";

test("a template keeps the blocks whose flag is set and rejects stray or unknown markers", () => {
  const template = "a\n{{#x}}\nb\n{{/x}}\n{{#y}}\nc\n{{/y}}\nd";
  assert.equal(renderTemplate(template, { x: true, y: false }), "a\nb\nd");
  assert.throws(() => renderTemplate(template, { x: true }), /Unknown block \{\{#y\}\}/);
  assert.throws(() => renderTemplate("{{#x}}\nb", { x: true }), /needs a matching marker/);
  assert.equal(agentInstructions("cli", "Mine.\n{{#mcp}}\nMCP\n{{/mcp}}"), "Mine.");
});

test("the instructions name MCP tools or botdepot commands, and the guides name neither", () => {
  const mcp = agentInstructions("mcp");
  const cli = agentInstructions("cli");
  assert.match(mcp, /illustrate/);
  assert.match(cli, /illustrate/);
  assert.match(mcp, /file viewer/i);
  assert.match(cli, /file viewer/i);
  assert.match(mcp, /mdx/);
  assert.match(cli, /mdx/);
  for (const component of ["<Excerpt", "<FileTree>", "<Columns>", "[!WARNING]", "<Icon", "$$"]) {
    assert.ok(mcp.includes(component), `mcp instructions name ${component}`);
    assert.ok(cli.includes(component), `cli instructions name ${component}`);
  }
  assert.match(mcp, /manual/);
  assert.match(cli, /manual/);
  assert.match(mcp, /#ui:<spot>/);
  assert.match(cli, /#ui:<spot>/);
  assert.match(mcp, /get_guide/);
  assert.match(mcp, /submit_artifact_source/);
  assert.match(mcp, /submit_artifact_file/);
  assert.doesNotMatch(mcp, /botdepot tool/);
  assert.match(cli, /botdepot tool submit_artifact_source --id <id> --kind diagram/);
  assert.match(cli, /botdepot tool submit_artifact_file --id <id> --path <path>/);
  assert.match(cli, /botdepot tool get_guide --topic diagram/);
  assert.doesNotMatch(cli, /\{\{/);
  assert.doesNotMatch(mcp, /\{\{/);
  for (const { topic, summary } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    assert.doesNotMatch(`${summary}\n${guide.content}`, /submit_artifact|get_guide|botdepot tool/);
  }
});

test("groupChatIntro names the agent and shows a reply for each tool channel", () => {
  const mcp = groupChatIntro("mcp", "coder", "reviewer");
  const cli = groupChatIntro("cli", "coder", "reviewer");

  for (const intro of [mcp, cli]) {
    assert.match(intro, /Your name is @coder\./);
    assert.ok(intro.includes('<message from="@reviewer" to="@coder">'));
    assert.doesNotMatch(intro, /\{\{/);
  }
  assert.match(mcp, /`send_message\(to="<sender>", message="<your reply>"\)`/);
  assert.doesNotMatch(mcp, /botdepot tool/);
  assert.match(cli, /botdepot tool send_message --to <sender>/);
});
