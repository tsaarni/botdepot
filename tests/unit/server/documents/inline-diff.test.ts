/** Unit tests for marking changed words inside changed diff lines. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HighlightToken } from "../../../../src/protocol/rest-api.ts";
import { markInlineChanges } from "../../../../src/server/documents/inline-diff.ts";

/** Marks a patch and shows each line with changed words as `[+…]` or `[-…]`. */
function marked(patch: string): string[] {
  const lines = patch
    .split("\n")
    .map((text) => ({ tokens: [{ content: text }] as HighlightToken[] }));
  markInlineChanges(
    lines,
    (line) => {
      const sign = line.tokens[0].content[0];
      return sign === "+" ? "add" : sign === "-" ? "remove" : undefined;
    },
    1,
  );
  return lines.map((line) =>
    line.tokens
      .map((t) => (t.change ? `[${t.change === "add" ? "+" : "-"}${t.content}]` : t.content))
      .join(""),
  );
}

describe("markInlineChanges", () => {
  it("pairs removed and added lines in order and marks the changed phrase", () => {
    assert.deepEqual(
      marked(
        [
          "-Mark it supported and mark the oldest version as unsupported.",
          "-Update the scan to add the branch.",
          "+Mark it supported and the previous release as unsupported.",
          "+Update the scan to replace the branch.",
        ].join("\n"),
      ),
      [
        "-Mark it supported and [-mark] the [-oldest version] as unsupported.",
        "-Update the scan to [-add] the branch.",
        "+Mark it supported and the [+previous release] as unsupported.",
        "+Update the scan to [+replace] the branch.",
      ],
    );
  });

  it("does not let blank lines take the place of a real pair", () => {
    assert.deepEqual(marked("-\n-let a = 1;\n+let a = 2;\n+"), [
      "-",
      "-let a = [-1];",
      "+let a = [+2];",
      "+",
    ]);
  });

  it("leaves a rewritten line unmarked", () => {
    const patch =
      "-The latest minor and two previous minors.\n+Replace the branch with the new one.";
    assert.deepEqual(marked(patch), patch.split("\n"));
  });

  it("keeps syntax tokens and splits them at the marks", () => {
    const lines = [
      {
        change: "remove" as const,
        tokens: [{ content: "let ", dark: "k" }, { content: "a = 1;" }],
      },
      { change: "add" as const, tokens: [{ content: "let ", dark: "k" }, { content: "a = 2;" }] },
    ];
    markInlineChanges(lines, (line) => line.change);
    assert.deepEqual(lines[1].tokens, [
      { content: "let ", dark: "k" },
      { content: "a = " },
      { content: "2", change: "add" },
      { content: ";" },
    ]);
  });
});
