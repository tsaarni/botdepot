/** Unit tests for prompt recall in the composer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  caretOnFirstLine,
  caretOnLastLine,
  stepHistory,
} from "../../../../../src/web/features/composer/prompt-history.ts";

describe("stepHistory", () => {
  it("steps older from the draft to the newest entry and stops at the oldest", () => {
    assert.equal(stepHistory(3, null, -1), 2);
    assert.equal(stepHistory(3, 1, -1), 0);
    assert.equal(stepHistory(3, 0, -1), undefined);
    assert.equal(stepHistory(0, null, -1), undefined);
  });

  it("steps newer and returns to the draft past the newest entry", () => {
    assert.equal(stepHistory(3, 0, 1), 1);
    assert.equal(stepHistory(3, 2, 1), null);
    assert.equal(stepHistory(3, null, 1), undefined);
  });
});

describe("stepHistory after the history shrank", () => {
  it("steps from just past the newest entry when the cursor is beyond the end", () => {
    assert.equal(stepHistory(3, 7, -1), 2);
    assert.equal(stepHistory(3, 7, 1), null);
    assert.equal(stepHistory(0, 4, -1), undefined);
  });
});

describe("caret edges", () => {
  it("finds the first and last line around the caret", () => {
    const text = "one\ntwo";
    assert.equal(caretOnFirstLine(text, 2), true);
    assert.equal(caretOnFirstLine(text, 5), false);
    assert.equal(caretOnLastLine(text, 5), true);
    assert.equal(caretOnLastLine(text, 2), false);
    assert.equal(caretOnFirstLine("", 0), true);
    assert.equal(caretOnLastLine("", 0), true);
  });
});
