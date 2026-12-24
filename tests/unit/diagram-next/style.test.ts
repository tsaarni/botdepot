/** The diagram compiler's built-in paint stays equal to the app theme's light paint. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { lightPaint } from "../../../src/diagram-next/style.ts";
import { picturePaintsOnce } from "../../../src/server/documents/diagram-picture.ts";

test("lightPaint matches the app's light theme", async () => {
  const { light } = await picturePaintsOnce();
  for (const [token, color] of Object.entries(lightPaint.colors))
    assert.equal(color, light.colors[token as keyof typeof light.colors], `color ${token}`);
  for (const [token, weight] of Object.entries(lightPaint.stroke))
    assert.equal(weight, light.stroke[token as keyof typeof light.stroke], `stroke ${token}`);
  assert.deepEqual(lightPaint.dash, light.dash);
});
