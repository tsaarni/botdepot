/** Unit tests for numbering the code links in a reply. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { numberCodeLinks } from "../../../src/web/code-links.ts";

describe("numberCodeLinks", () => {
  it("numbers line links in order, reuses numbers, and skips code and plain file links", () => {
    const reply = [
      "See [greet](src/a.ts#L6-L8) and [types](src/a.ts#L1-L4).",
      "Again [greet](src/a.ts#L6-L8), the [file](src/a.ts), and [web](https://x.dev/a#L1).",
      "```md",
      "[in code](src/b.ts#L1)",
      "```",
      "Inline `[x](src/c.ts#L2)` and [b](<src/b c.ts#L9>) and [colon](src/d.ts:12).",
    ].join("\n");
    assert.deepEqual(
      numberCodeLinks(reply).map((m) => [m.number, m.path, m.startLine, m.endLine]),
      [
        [1, "src/a.ts", 6, 8],
        [2, "src/a.ts", 1, 4],
        [3, "src/b c.ts", 9, 9],
        [4, "src/d.ts", 12, 12],
      ],
    );
  });

  it("takes a known kind from the link title and ignores other titles", () => {
    const reply =
      '[a](x.ts#L1 "bug") [b](x.ts#L2 \'Question\') [c](x.ts#L3 (nit)) [d](x.ts#L4 "see this")';
    assert.deepEqual(
      numberCodeLinks(reply).map((m) => m.kind),
      ["bug", "question", "nit", undefined],
    );
  });

  it("numbers character ranges on one line apart", () => {
    const marks = numberCodeLinks(
      "[a](x.ts#L2C1-L2C4) [b](x.ts#L2C6-L2C9) [a again](x.ts#L2C1-L2C4)",
    );
    assert.deepEqual(
      marks.map((m) => [m.number, m.startColumn, m.endColumn]),
      [
        [1, 1, 4],
        [2, 6, 9],
      ],
    );
  });
});
