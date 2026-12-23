/** Unit tests for reading a figure's code blocks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFigureContent } from "../../../../src/server/documents/figure-source.ts";

const JSON_BLOCK = '```json\n{"nodes": {"a": "A"}}\n```';
const JS_BLOCK = '```js\nstep("Go", () => {});\n```';

test("a figure is read from its json and js blocks, in any order", () => {
  for (const text of [`${JSON_BLOCK}\n\n${JS_BLOCK}`, `${JS_BLOCK}\n${JSON_BLOCK}\n`]) {
    assert.deepEqual(parseFigureContent(text), {
      source: { json: '{"nodes": {"a": "A"}}', js: 'step("Go", () => {});' },
      diagnostics: [],
    });
  }
});

test("a figure's wrong, repeated, empty, or missing blocks are errors", () => {
  const codes = (text: string) => parseFigureContent(text).diagnostics.map((d) => d.code);
  assert.deepEqual(codes('{"nodes": {"a": "A"}}'), ["NO_BLOCK"]);
  assert.deepEqual(codes('{\n\n    "nodes": {}\n}'), ["NO_BLOCK"]);
  assert.deepEqual(codes("```\n{}\n```"), ["NO_BLOCK"]);
  assert.deepEqual(codes(""), ["NO_BLOCK"]);
  assert.deepEqual(codes("```yaml\na: 1\n```"), ["BLOCK_LANGUAGE"]);
  assert.deepEqual(codes(`${JSON_BLOCK}\n\n${JSON_BLOCK}`), ["BLOCK_REPEATED"]);
  assert.deepEqual(codes("```js\n```"), ["BLOCK_EMPTY"]);
  assert.deepEqual(codes(`Here it is:\n\n${JSON_BLOCK}`), ["TEXT_OUTSIDE_BLOCK"]);
});
