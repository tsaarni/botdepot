/** Unit tests for building `lines` prompt references from shown file lines. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HighlightedLine } from "../../../../../src/protocol/rest-api.ts";
import { lineQuote } from "../../../../../src/web/features/viewer/line-quote.ts";

function shown(...texts: string[]): HighlightedLine[] {
  return texts.map((content, i) => ({ lineNumber: i + 1, tokens: content ? [{ content }] : [] }));
}

describe("lineQuote", () => {
  it("joins the token text of the selected lines", () => {
    assert.deepEqual(
      lineQuote({ path: "/r/a.ts" }, shown("a", "", "c", "d"), { startLine: 2, endLine: 3 }),
      {
        kind: "lines",
        path: "/r/a.ts",
        startLine: 2,
        endLine: 3,
        text: "\nc",
      },
    );
  });

  it("clamps the range to shown lines and keeps the guest session", () => {
    const ref = lineQuote({ path: "/r/a.ts", sessionId: "s1" }, shown("a", "b"), {
      startLine: 2,
      endLine: 9,
    });
    assert.equal(ref?.endLine, 2);
    assert.equal(ref?.fromSessionId, "s1");
    assert.equal(lineQuote({ path: "/r/a.ts" }, shown("a"), { startLine: 5, endLine: 6 }), null);
  });

  it("cuts the first and last line at the columns of a character range", () => {
    const lines = shown("const a = 1;", "let b = 2;");
    assert.deepEqual(
      lineQuote({ path: "/r/a.ts" }, lines, {
        startLine: 1,
        endLine: 1,
        startColumn: 7,
        endColumn: 11,
      }),
      {
        kind: "lines",
        path: "/r/a.ts",
        startLine: 1,
        endLine: 1,
        startColumn: 7,
        endColumn: 11,
        text: "a = 1",
      },
    );
    assert.equal(
      lineQuote({ path: "/r/a.ts" }, lines, {
        startLine: 1,
        endLine: 2,
        startColumn: 11,
        endColumn: 5,
      })?.text,
      "1;\nlet b",
    );
    // A range clamped to the shown lines quotes them whole.
    const clamped = lineQuote({ path: "/r/a.ts" }, lines, {
      startLine: 1,
      endLine: 9,
      startColumn: 3,
      endColumn: 2,
    });
    assert.equal(clamped?.startColumn, undefined);
  });

  it("truncates long quotes", () => {
    const ref = lineQuote({ path: "/r/a.ts" }, shown("x".repeat(5000)), {
      startLine: 1,
      endLine: 1,
    });
    assert.ok(ref?.text.endsWith("… (truncated)"));
    assert.equal(ref?.text.length, 4000 + "… (truncated)".length);
  });
});
