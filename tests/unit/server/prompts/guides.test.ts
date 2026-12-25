/** Unit tests for guide files: frontmatter parsing and the guides shipped in `src/server/prompts/guides/`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { lucideIcons } from "../../../../src/server/documents/lucide-icons.ts";
import {
  formatManualContext,
  getGuide,
  listGuides,
  parseGuide,
} from "../../../../src/server/prompts/guides.ts";
import { extractUiSpotLinks, isUiSpot, UI_SPOTS } from "../../../../src/shared/ui-spots.ts";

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
    [
      "agent-animation",
      "agent-diagram",
      "agent-markdown",
      "agent-project",
      "user-agent-differences",
      "user-architecture",
      "user-manual",
      "user-settings",
      "user-shortcuts",
    ],
  );
  const markdown = getGuide(" Agent-Markdown ");
  assert.ok(markdown);
  assert.equal(markdown.title, "Markdown Response Components");
  assert.ok(markdown.content.startsWith("# Markdown in BotDepot"));
  assert.doesNotMatch(markdown.content, /^---/);
  assert.equal(getGuide("missing"), null);
});

test("every guide names its audience", () => {
  for (const { topic } of listGuides()) assert.match(topic, /^(agent|user)-/);
});

test("every <Icon name> in the shipped guides is a Lucide icon", () => {
  for (const { topic } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    for (const match of guide.content.matchAll(/<Icon name="([^"]+)"/g)) {
      assert.ok(lucideIcons().body(match[1]), `Guide "${topic}" uses unknown icon "${match[1]}"`);
    }
  }
});

test("guides link only valid #ui:<spot> IDs, the manual links every one, and it takes runtime context", () => {
  for (const { topic } of listGuides()) {
    const guide = getGuide(topic);
    assert.ok(guide);
    for (const spot of extractUiSpotLinks(guide.content)) {
      assert.ok(isUiSpot(spot), `Guide "${topic}" references unknown UI spot "#ui:${spot}"`);
    }
  }

  const linked = new Set(extractUiSpotLinks(getGuide("user-manual")?.content ?? ""));
  for (const spot of Object.keys(UI_SPOTS)) {
    assert.ok(linked.has(spot), `Guide "user-manual" never links UI spot "#ui:${spot}"`);
  }

  const ctx = {
    launchEnabled: true,
    agents: ["Claude Code", "Kiro"],
    tls: true,
    loopbackOnly: false,
    configDir: "~/.config/botdepot",
    stateDir: "~/.local/state/botdepot",
    session: {
      agentName: "Claude Code",
      features: {
        canSteer: true,
        canRestore: true,
        canFork: false,
        acceptedAttachments: true,
      },
    },
  };
  const manual = getGuide("user-manual", ctx);
  assert.ok(manual);
  assert.match(manual.content, /## Current BotDepot instance/);
  assert.match(manual.content, /HTTPS\/WSS \(network-accessible\)/);
  assert.match(manual.content, /Claude Code, Kiro/);
  assert.match(manual.content, /Config directory:\*\* `~\/\.config\/botdepot`/);
  assert.match(manual.content, /State directory:\*\* `~\/\.local\/state\/botdepot`/);
  assert.match(manual.content, /Not supported by this agent:.*fork\/rewind/);

  const markdown = getGuide("agent-markdown", ctx);
  assert.ok(markdown);
  assert.doesNotMatch(markdown.content, /Current BotDepot instance/);
  assert.ok(formatManualContext(ctx).includes("Current session agent"));

  const starting = formatManualContext({ ...ctx, session: { agentName: "Kiro" } });
  assert.match(starting, /not known yet/);
  assert.doesNotMatch(starting, /Not supported by this agent/);
  assert.doesNotMatch(formatManualContext({ ...ctx, tls: false }), /HTTPS/);
});
