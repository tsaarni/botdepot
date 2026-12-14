/** Unit tests for where a `<Steps>` walkthrough step shows the file viewer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { numberCodeLinks } from "../../../src/web/code-links.ts";
import { stepPlace } from "../../../src/web/code-walkthrough.ts";

describe("stepPlace", () => {
  const marks = numberCodeLinks("[a](src/a.ts#L1-L4) [b](src/b.ts#L9) [c](src/a.ts#L6C3-L6C8)");

  it("opens the step's first file link with the reply's marks in that file", () => {
    const place = stepPlace(["https://x.dev", "src/a.ts#L6C3-L6C8", "src/b.ts#L9"], marks);
    assert.equal(place?.target.path, "src/a.ts");
    assert.equal(place?.target.startColumn, 3);
    assert.deepEqual(
      place?.target.marks?.map((m) => m.number),
      [1, 3],
    );
    assert.deepEqual(place?.range, { startLine: 6, endLine: 6, startColumn: 3, endColumn: 8 });
    assert.equal(
      stepPlace(["src/b.ts#L9"], numberCodeLinks('[b](src/b.ts#L9 "bug")'))?.kind,
      "bug",
    );
  });

  it("shows nothing for a step without file links", () => {
    assert.equal(stepPlace(["https://x.dev", "#heading"], marks), null);
  });
});
