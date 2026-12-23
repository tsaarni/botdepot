/** Unit tests for the shipped skills and how a skill expands into a prompt. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { splitFrontmatter } from "../../../../src/server/prompts/frontmatter.ts";
import { expandSkill, parseSkill, SHIPPED_SKILLS } from "../../../../src/server/prompts/skills.ts";

test("each shipped skill names its own folder, as agents require when users copy it", () => {
  assert.ok(SHIPPED_SKILLS.some((s) => s.name === "botdepot-review"));
  for (const skill of SHIPPED_SKILLS) {
    const file = new URL(
      `../../../../src/server/prompts/skills/${skill.name}/SKILL.md`,
      import.meta.url,
    );
    assert.equal(splitFrontmatter(readFileSync(file, "utf8"))?.fields.get("name"), skill.name);
  }
});

test("parseSkill reads the description and unquoted argument hint, and needs a prompt", () => {
  const text = '---\nname: fix\ndescription: Fix it\nargument-hint: "[issue]"\n---\nFix.\n';
  assert.deepEqual(parseSkill("fix", text), {
    name: "fix",
    description: "Fix it",
    argumentHint: "[issue]",
    body: "Fix.",
  });
  assert.throws(() => parseSkill("fix", "---\ndescription: Fix it\n---\n"), /prompt/);
});

test("expandSkill appends the input only when there is some", () => {
  const skill = { name: "fix", description: "Fix it", body: "Fix." };
  assert.equal(expandSkill(skill, "pr 12"), "Fix.\n\nARGUMENTS: pr 12");
  assert.equal(expandSkill(skill, ""), "Fix.");
});
