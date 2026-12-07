/** Unit tests for the `#ui:<spot>` UI landmark registry and Markdown link helpers. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  extractUiSpotLinks,
  isUiSpot,
  parseUiSpotHref,
  UI_SPOTS,
} from "../../../src/shared/ui-spots.ts";

test("parseUiSpotHref parses known #ui:<spot> links and ignores others", () => {
  assert.equal(parseUiSpotHref("#ui:dock"), "dock");
  assert.equal(parseUiSpotHref("  #UI:Sessions-Drawer "), "sessions-drawer");
  assert.equal(parseUiSpotHref("#ui:unknown-spot"), null);
  assert.equal(parseUiSpotHref("#heading"), null);
  assert.equal(parseUiSpotHref("#diagram--node"), null);
  assert.equal(parseUiSpotHref("https://example.com"), null);
  assert.equal(parseUiSpotHref(undefined), null);
});

test("every fallback spot in UI_SPOTS is a valid spot ID", () => {
  for (const [id, meta] of Object.entries(UI_SPOTS)) {
    assert.ok(isUiSpot(id));
    if ("fallback" in meta && meta.fallback) {
      assert.ok(isUiSpot(meta.fallback), `Invalid fallback "${meta.fallback}" for spot "${id}"`);
    }
  }
});

test("extractUiSpotLinks finds all #ui:<spot> links in Markdown", () => {
  const md = "See [Dock](#ui:dock), [Drawer](#UI:sessions-drawer), and [Auth](#auth-flow).";
  assert.deepEqual(extractUiSpotLinks(md), ["dock", "sessions-drawer"]);
});

test("every UI_SPOTS entry has a matching data-ui-spot attribute in src/web/", () => {
  const webRoot = path.resolve(import.meta.dirname, "../../../src/web");
  const tagged = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".tsx")) {
        const text = readFileSync(full, "utf8");
        for (const match of text.matchAll(/\b(?:data-ui-spot|uiSpot)="([a-z0-9-]+)"/g)) {
          tagged.add(match[1]);
        }
      }
    }
  };
  walk(webRoot);
  for (const spot of Object.keys(UI_SPOTS)) {
    assert.ok(tagged.has(spot), `UI spot "${spot}" is not tagged with data-ui-spot in src/web/`);
  }
  for (const spot of tagged) {
    assert.ok(isUiSpot(spot), `Unknown data-ui-spot="${spot}" in src/web/ is not in UI_SPOTS`);
  }
});
