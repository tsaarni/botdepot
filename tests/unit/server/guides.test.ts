/** Unit tests for guide files: frontmatter parsing and the guides shipped in `src/server/guides/`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatManualContext,
  getGuide,
  listGuides,
  parseGuide,
} from "../../../src/server/guides.ts";
import { lucideIcons } from "../../../src/server/lucide-icons.ts";
import { extractUiSpotLinks, isUiSpot, UI_SPOTS } from "../../../src/shared/ui-spots.ts";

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
      "diagram",
      "diagram-sequences",
      "diagram-structures",
      "diagram-timelines",
      "diagram-trees",
      "manual",
      "manual-agents",
      "manual-settings",
      "manual-shortcuts",
      "mdx",
    ],
  );
  const mdx = getGuide(" MDX ");
  assert.ok(mdx);
  assert.equal(mdx.title, "MDX Response Components");
  assert.ok(mdx.content.startsWith("# MDX in BotDepot"));
  assert.doesNotMatch(mdx.content, /^---/);
  assert.equal(getGuide("missing"), null);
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

  const linked = new Set(extractUiSpotLinks(getGuide("manual")?.content ?? ""));
  for (const spot of Object.keys(UI_SPOTS)) {
    assert.ok(linked.has(spot), `Guide "manual" never links UI spot "#ui:${spot}"`);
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
        canCompact: true,
        acceptedAttachments: true,
      },
    },
  };
  const manual = getGuide("manual", ctx);
  assert.ok(manual);
  assert.match(manual.content, /## Current BotDepot Instance/);
  assert.match(manual.content, /HTTPS\/WSS \(network-accessible\)/);
  assert.match(manual.content, /Claude Code, Kiro/);
  assert.match(manual.content, /Config directory:\*\* `~\/\.config\/botdepot`/);
  assert.match(manual.content, /State directory:\*\* `~\/\.local\/state\/botdepot`/);
  assert.match(manual.content, /Not supported by this agent:.*fork\/rewind/);

  const mdx = getGuide("mdx", ctx);
  assert.ok(mdx);
  assert.doesNotMatch(mdx.content, /Current BotDepot Instance/);
  assert.ok(formatManualContext(ctx).includes("Current session agent"));

  const starting = formatManualContext({ ...ctx, session: { agentName: "Kiro" } });
  assert.match(starting, /not known yet/);
  assert.doesNotMatch(starting, /Not supported by this agent/);
  assert.doesNotMatch(formatManualContext({ ...ctx, tls: false }), /HTTPS/);
});
