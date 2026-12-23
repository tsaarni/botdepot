/** Unit tests for CSV/TSV parsing and the Markdown table preview. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  delimitedToMarkdown,
  parseDelimited,
} from "../../../../src/server/documents/delimited-table.ts";

describe("parseDelimited", () => {
  it("handles quotes, doubled quotes, embedded delimiters and line breaks, and CRLF", () => {
    assert.deepEqual(parseDelimited('a,"b, c","say ""hi"""\r\n1,"two\nlines",\n', ","), [
      ["a", "b, c", 'say "hi"'],
      ["1", "two\nlines", ""],
    ]);
    assert.deepEqual(parseDelimited("x\ty\n1\t2", "\t"), [
      ["x", "y"],
      ["1", "2"],
    ]);
  });
});

describe("delimitedToMarkdown", () => {
  it("pads short rows and escapes Markdown in cells", () => {
    assert.equal(
      delimitedToMarkdown("h1,h2\n*a*|b\n", ","),
      "| h1 | h2 |\n| --- | --- |\n| \\*a\\*\\|b |  |",
    );
  });
});
