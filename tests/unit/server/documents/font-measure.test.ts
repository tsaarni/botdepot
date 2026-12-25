/** Text as glyph outlines for pictures: characters the web fonts leave out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fontMeasure, textGlyphs } from "../../../../src/server/documents/font-measure.ts";

const families = ["Inter Variable", "JetBrains Mono Variable"];
const spec = (family: string) => ({ family, size: 100, weight: 400 });

test("symbols the web fonts lack are drawn, not boxed", () => {
  const { measure } = fontMeasure();
  for (const family of families)
    for (const char of "→←↔≥≤≠✓✔✗✘✕☑●○■▲▼★⇒↕≈∞∑⌘⚠") {
      const glyphs = textGlyphs(char, spec(family), 0, 0);
      assert.ok(glyphs.length > 0, char);
      assert.ok(!glyphs.some((g) => g.key.startsWith("box|")), `${char} in ${family} is a box`);
      assert.ok(measure(char, spec(family)) > 0, char);
    }
});

test("a non-breaking hyphen is a hyphen, spaces draw nothing, and invisible characters take no room", () => {
  const { measure } = fontMeasure();
  for (const family of families) {
    const font = spec(family);
    assert.deepEqual(textGlyphs("a\u2011b", font, 0, 0), textGlyphs("a-b", font, 0, 0));
    for (const space of "\u00a0\u2009\u202f\u3000") {
      assert.deepEqual(textGlyphs(space, font, 0, 0), []);
      assert.ok(measure(space, font) > 0, `U+${space.codePointAt(0)?.toString(16)} in ${family}`);
    }
    assert.equal(measure("⚠\ufe0f", font), measure("⚠", font));
    assert.equal(measure("a\u00adb\u200dc", font), measure("abc", font));
  }
});

test("a character no font has is a box of 1 em", () => {
  const { measure, uncovered } = fontMeasure();
  assert.equal(measure("語", spec("Inter Variable")), 100);
  assert.deepEqual([...uncovered], ["語"]);
  assert.match(textGlyphs("語", spec("Inter Variable"), 0, 0)[0]?.key ?? "", /^box\|/);
});
