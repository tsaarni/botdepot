/** Text as glyph outlines for exported pictures: characters the web fonts leave out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { textGlyphs } from "../../../../src/server/documents/font-measure.ts";

test("arrows and comparison signs the web fonts lack are drawn, not boxed", () => {
  for (const family of ["Inter Variable", "JetBrains Mono Variable"])
    for (const char of "→←↔≥≤≠") {
      const glyphs = textGlyphs(char, { family, size: 14, weight: 400 }, 0, 0);
      assert.ok(glyphs.length > 0, char);
      assert.ok(!glyphs.some((g) => g.key.startsWith("box|")), `${char} in ${family} is a box`);
    }
});
