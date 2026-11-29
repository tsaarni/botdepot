/** Unit tests for the width steps that wide chat blocks snap to. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { widthStep, widthSteps } from "../../../src/web/width-step.ts";

test("widthStep snaps up to the smallest step that holds the content", () => {
  assert.equal(widthStep(0), 600);
  assert.equal(widthStep(420), 600);
  assert.equal(widthStep(600), 600);
  assert.equal(widthStep(601), 760);
  assert.equal(widthStep(760), 760);
  assert.equal(widthStep(900), 960);
});

test("widthStep caps content wider than the frame at the frame", () => {
  assert.equal(widthStep(1400), widthSteps[widthSteps.length - 1]);
});
