import assert from "node:assert/strict";
import { test } from "node:test";
import { stepIndex, wrapStep } from "../../../../src/web/base/keys.ts";

/** Unit tests for arrow, Home, and End movement through lists. */

test("stepIndex wraps, starts from outside the list, and follows its axis", () => {
  assert.equal(stepIndex("ArrowDown", 2, 3), 0);
  assert.equal(stepIndex("ArrowUp", 0, 3), 2);
  assert.equal(stepIndex("ArrowDown", -1, 3), 0);
  assert.equal(stepIndex("ArrowUp", -1, 3), 2);
  assert.equal(stepIndex("End", 0, 3), 2);
  assert.equal(stepIndex("ArrowRight", 0, 3), undefined);
  assert.equal(stepIndex("ArrowRight", 0, 3, "horizontal"), 1);
  assert.equal(stepIndex("ArrowUp", 1, 3, "both"), 0);
  assert.equal(stepIndex("ArrowDown", 0, 0), undefined);
});

test("wrapStep wraps and starts from no item at either end", () => {
  assert.equal(wrapStep(-1, 3, 1), 0);
  assert.equal(wrapStep(-1, 3, -1), 2);
  assert.equal(wrapStep(2, 3, 1), 0);
  assert.equal(wrapStep(0, 3, -1), 2);
  assert.equal(wrapStep(0, 0, 1), -1);
});
