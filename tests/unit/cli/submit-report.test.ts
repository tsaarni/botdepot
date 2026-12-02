/** Unit tests for the `botdepot submit` report an agent reads in its shell output. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { submitReport } from "../../../src/cli/submit-report.ts";

describe("submitReport", () => {
  it("lists warnings and the reference for a submitted diagram", () => {
    const text = submitReport("flow", {
      ok: true,
      kind: "diagram",
      rev: 2,
      diagnostics: [{ severity: "warning", code: "LABEL_OVERLAP", message: "Labels overlap" }],
      reference: '<Diagram id="flow" />',
    });
    assert.equal(
      text,
      [
        'Submitted diagram "flow" revision 2.',
        "",
        "diagnostics:",
        "- warning LABEL_OVERLAP: Labels overlap",
        "",
        'Reference: <Diagram id="flow" />',
      ].join("\n"),
    );
  });

  it("says a failed revision needs fixing and gives no reference", () => {
    const text = submitReport("flow", {
      ok: false,
      rev: 3,
      diagnostics: [{ severity: "error", code: "DRAW_FAILED", message: "d.bx is not a function" }],
    });
    assert.match(text, /^Failed artifact "flow" revision 3\. Fix the errors/);
    assert.match(text, /- error DRAW_FAILED: d\.bx is not a function/);
    assert.doesNotMatch(text, /Reference/);
  });
});
