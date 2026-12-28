/** Unit tests for marking the text that stays the same in changed diff lines. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HighlightToken } from "../../../../src/protocol/rest-api.ts";
import { markKeptText } from "../../../../src/server/documents/inline-diff.ts";

/** Marks a patch and shows the changed text of each paired line as `[+…]` or `[-…]`. */
function marked(patch: string): string[] {
  const lines = patch.split("\n").map((text) => ({
    sign: text[0] ?? "",
    tokens: [{ content: text.slice(1) }] as HighlightToken[],
  }));
  markKeptText(lines, ({ sign }) => (sign === "+" ? "add" : sign === "-" ? "remove" : undefined));
  return lines.map(({ sign, tokens }) => {
    const paired = tokens.some((t) => t.kept);
    const show = (t: HighlightToken) => (paired && !t.kept ? `[${sign}${t.content}]` : t.content);
    return sign + tokens.map(show).join("");
  });
}

describe("markKeptText", () => {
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

  it("pairs a line with a much longer one that contains it", () => {
    const more = '"! Welcome back, it is good to see you here again after such a long time."';
    assert.deepEqual(marked(`-  return "Hello " + name;\n+  return "Hello " + name + ${more};`), [
      '-  return "Hello " + name;',
      `+  return "Hello " + name [++ ${more}];`,
    ]);
  });

  it("does not pair lines that share only indentation or a common word", () => {
    const patch =
      "-          private info?: Info;\n+          private readonly sockets = new Server({ port: 0 });";
    assert.deepEqual(marked(patch), patch.split("\n"));
  });

  it("keeps syntax tokens and splits them at the marks", () => {
    const lines = [
      {
        change: "remove" as const,
        tokens: [{ content: "let ", kind: "keyword" as const }, { content: "a = 1;" }],
      },
      {
        change: "add" as const,
        tokens: [{ content: "let ", kind: "keyword" as const }, { content: "a = 2;" }],
      },
    ];
    markKeptText(lines, (line) => line.change);
    assert.deepEqual(lines[1].tokens, [
      { content: "let ", kind: "keyword", kept: true },
      { content: "a = ", kept: true },
      { content: "2" },
      { content: ";", kept: true },
    ]);
  });
});
