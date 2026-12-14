/** Unit tests for where a `<Steps>` walkthrough step shows the file viewer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stepPlaces } from "../../../src/web/code-walkthrough.ts";

describe("stepPlaces", () => {
  const places = stepPlaces([
    [{ href: "src/a.ts#L1-L4" }],
    [{ href: "https://x.dev" }, { href: "src/b.ts#L9", title: "bug" }],
    [{ href: "#heading" }],
    [{ href: "src/a.ts#L6C3-L6C8" }, { href: "src/b.ts#L2" }],
  ]);

  it("opens each step's first file link, with the steps in that file numbered by step", () => {
    const place = places[3];
    assert.equal(place?.target.path, "src/a.ts");
    assert.deepEqual(place?.range, { startLine: 6, endLine: 6, startColumn: 3, endColumn: 8 });
    assert.deepEqual(
      place?.target.marks?.map((m) => m.number),
      [1, 4],
    );
    assert.equal(places[1]?.kind, "bug");
    assert.equal(places[1]?.target.marks?.[0]?.kind, "bug");
  });

  it("shows nothing for a step without file links", () => {
    assert.equal(places[2], null);
  });
});
