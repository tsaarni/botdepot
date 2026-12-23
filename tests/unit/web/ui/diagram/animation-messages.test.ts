/** Unit tests for the messages an animation's sandboxed frame may send. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFrameMessage } from "../../../../../src/web/ui/diagram/animation-messages.ts";

test("only well-formed messages pass, without extra fields", () => {
  const option = { name: "PKCE", values: ["Off", "On"], value: "On" };
  assert.deepEqual(
    parseFrameMessage({ type: "ready", steps: ["One"], options: [option], html: "<b>" }),
    { type: "ready", steps: ["One"], options: [option] },
  );
  assert.deepEqual(parseFrameMessage({ type: "error", message: "x", line: -1 }), {
    type: "error",
    message: "x",
  });
  for (const bad of [
    undefined,
    "hello",
    { type: "at", step: 1.5 },
    { type: "ready", steps: [{ toString: "x" }], options: [] },
    { type: "ready", steps: new Array(101).fill("x"), options: [] },
    { type: "ready", steps: [], options: [{ name: "x", values: [1], value: "1" }] },
  ])
    assert.equal(parseFrameMessage(bad), undefined);
});
