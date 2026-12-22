/** Unit tests for the width steps that boxed chat blocks snap to. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { widthStep } from "../../../../../src/web/ui/components/width-step.ts";

const steps = [760, 960];

test("widthStep starts at the first step and snaps up to the next", () => {
  assert.equal(widthStep(0, steps), 760);
  assert.equal(widthStep(600, steps), 760);
  assert.equal(widthStep(760, steps), 760);
  assert.equal(widthStep(761, steps), 960);
  assert.equal(widthStep(900, steps), 960);
});

test("widthStep caps content wider than the last step at the last step", () => {
  assert.equal(widthStep(1400, steps), 960);
});

test("widthStep keeps an indented block's right edge on the step lines", () => {
  assert.equal(widthStep(0, steps, 32), 728);
  assert.equal(widthStep(728, steps, 32), 728);
  assert.equal(widthStep(729, steps, 32), 928);
  assert.equal(widthStep(2000, steps, 32), 928);
});
