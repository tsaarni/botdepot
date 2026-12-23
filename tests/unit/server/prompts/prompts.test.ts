/** Unit tests for the prompt files shipped in `src/server/prompts/templates/` and their rendering. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getGuide, listGuides } from "../../../../src/server/prompts/guides.ts";
import {
  agentInstructions,
  groupChatIntro,
  memberJoin,
  renderTemplate,
  teamMessage,
} from "../../../../src/server/prompts/prompts.ts";

test("a template keeps the blocks whose flag is set and rejects stray or unknown markers", () => {
  const template = "a\n{{#x}}\nb\n{{/x}}\n{{#y}}\nc\n{{/y}}\nd";
  assert.equal(renderTemplate(template, { x: true, y: false }), "a\nb\nd");
  assert.throws(() => renderTemplate(template, { x: true }), /Unknown block \{\{#y\}\}/);
  assert.throws(() => renderTemplate("{{#x}}\nb", { x: true }), /needs a matching marker/);
  assert.equal(agentInstructions("cli", " \n"), agentInstructions("cli"));
  assert.equal(agentInstructions("cli", "Mine.\n"), `${agentInstructions("cli")}\n\nMine.`);
});

test("the instructions name MCP tools or botdepot commands, and the guides name neither", () => {
  const mcp = agentInstructions("mcp");
  const cli = agentInstructions("cli");
  assert.match(mcp, /illustrate/);
  assert.match(cli, /illustrate/);
  assert.match(mcp, /file viewer/i);
  assert.match(cli, /file viewer/i);
  assert.match(mcp, /guide `agent-markdown`/);
  assert.match(cli, /guide `agent-markdown`/);
  for (const component of ["<Excerpt", "<FileTree>", "<Columns>", "[!NOTE]", "<Icon", "$$"]) {
    assert.ok(mcp.includes(component), `mcp instructions name ${component}`);
    assert.ok(cli.includes(component), `cli instructions name ${component}`);
  }
  assert.match(mcp, /`user-\*`/);
  assert.match(cli, /`user-\*`/);
  assert.match(mcp, /get_guide/);
  assert.match(mcp, /submit_diagram/);
  assert.match(mcp, /submit_file/);
  assert.match(mcp, /check_document/);
  assert.doesNotMatch(mcp, /botdepot tool/);
  assert.match(cli, /botdepot tool submit_diagram --id <id>/);
  assert.match(cli, /botdepot tool submit_file --id <id> --path <path>/);
  assert.match(cli, /botdepot tool check_document --path <path>/);
  assert.match(cli, /botdepot tool get_guide`.*`--topic agent-diagram`/);
  assert.doesNotMatch(cli, /\{\{/);
  assert.doesNotMatch(mcp, /\{\{/);
  for (const { topic, summary } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    assert.doesNotMatch(
      `${summary}\n${guide.content}`,
      /submit_diagram|submit_file|check_document|export_diagram|get_guide|botdepot tool/,
    );
  }
});

test("join and reply frames give the literal post call for each tool channel", () => {
  const intro = groupChatIntro("reviewer");
  assert.match(intro, /^<botdepot-team-hello you="@reviewer">\n[\s\S]*\n<\/botdepot-team-hello>$/);
  assert.doesNotMatch(intro, /\{\{|send_message/);

  assert.equal(
    memberJoin("mcp", "@coder", "8a1bbb12", true),
    [
      '<botdepot-team-join member="@coder">',
      'To post to @coder, call send_message(to="@coder", message="…", session_id="8a1bbb12").',
      "",
      'To post to the user of @coder\'s session, call send_message(to="user", message="…", session_id="8a1bbb12").',
      "</botdepot-team-join>",
    ].join("\n"),
  );
  assert.doesNotMatch(memberJoin("mcp", "@reviewer", "c3f901a4", false), /to="user"/);
  assert.ok(
    memberJoin("cli", "@coder", "8a1bbb12", true).includes(
      "botdepot tool send_message --to user --session_id 8a1bbb12 --message - <<'TEAM_POST_END'\n…\nTEAM_POST_END",
    ),
  );

  const frame =
    '<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">\nHi {{to}}\n</botdepot-team-msg>';
  assert.equal(
    teamMessage("mcp", frame, "user", "8a1bbb12"),
    `${frame}\n\n<botdepot-team-reply to="user">\nAnswer only if the message asks a question or for work; do not answer greetings, thanks, or acknowledgements. Either way, tell your user in one short sentence what you did.\nTo answer the user, call send_message(to="user", message="…", session_id="8a1bbb12").\n</botdepot-team-reply>`,
  );
  assert.equal(
    teamMessage("mcp", frame, "@coder", "8a1bbb12"),
    `${frame}\n\n<botdepot-team-reply to="@coder">\nAnswer only if the message asks a question or for work; do not answer greetings, thanks, or acknowledgements. Either way, tell your user in one short sentence what you did.\nTo answer @coder, call send_message(to="@coder", message="…", session_id="8a1bbb12").\n</botdepot-team-reply>`,
  );
  assert.ok(
    teamMessage("cli", frame, "@coder", "8a1bbb12").includes(
      "To answer @coder, run:\n\n```sh\nbotdepot tool send_message --to @coder --session_id 8a1bbb12 --message - <<'TEAM_POST_END'",
    ),
  );
});
