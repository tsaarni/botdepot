/** Unit tests for how steps show each diagram element. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { elementState, type StepView } from "../../../src/diagram-next/step-view.ts";

const view = (active: number | undefined): StepView => ({
  steps: [{ elements: new Set(["a"]), whole: false }],
  active,
  build: false,
  stepOnly: new Set(["b"]),
  ends: new Map([["a->b", ["a", "b"]]]),
});

test("an edge is absent while one of its ends is", () => {
  assert.equal(elementState("b", view(undefined)), "absent");
  assert.equal(elementState("a->b", view(undefined)), "absent");
  assert.equal(elementState("a->b", view(0)), "absent");
  assert.equal(elementState("a", view(0)), "focus");
});

test("build shows what earlier steps focused plainly and hides what later steps focus", () => {
  const build = (active: number): StepView => ({
    steps: [
      { elements: new Set(["a"]), whole: false },
      { elements: new Set(["b"]), whole: false },
    ],
    active,
    build: true,
    stepOnly: new Set(),
    ends: new Map([["a->b", ["a", "b"]]]),
  });
  assert.deepEqual(
    ["a", "b", "a->b", "c"].map((id) => elementState(id, build(0))),
    ["focus", "hidden", "hidden", undefined],
  );
  assert.deepEqual(
    ["a", "b", "a->b", "c"].map((id) => elementState(id, build(1))),
    [undefined, "focus", undefined, undefined],
  );
});
