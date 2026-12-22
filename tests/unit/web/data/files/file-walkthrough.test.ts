/** Unit tests for which lists are file walkthroughs and where each stop shows the file viewer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isWalkthrough,
  walkthroughStops,
} from "../../../../../src/web/data/files/file-walkthrough.ts";

describe("walkthroughStops", () => {
  const stops = walkthroughStops([
    [{ href: "src/a.ts#L1-L4" }, { href: "https://x.dev" }, { href: "src/b.ts#L9", title: "bug" }],
    [{ href: "#heading" }, { href: "src/a.ts" }],
    [{ href: "src/a.ts#L6C3-L6C8" }],
  ]);

  it("stops at every link to lines, in reading order, numbered by item", () => {
    assert.deepEqual(
      stops.map((s) => [s.item, s.href]),
      [
        [0, "src/a.ts#L1-L4"],
        [0, "src/b.ts#L9"],
        [2, "src/a.ts#L6C3-L6C8"],
      ],
    );
    assert.deepEqual(stops[2]?.range, { startLine: 6, endLine: 6, startColumn: 3, endColumn: 8 });
    assert.equal(stops[1]?.kind, "bug");
  });

  it("marks every stop in the same file", () => {
    assert.deepEqual(
      stops[0]?.target.marks?.map((m) => [m.number, m.startLine]),
      [
        [1, 1],
        [3, 6],
      ],
    );
    assert.deepEqual(stops[1]?.target.marks, [
      { number: 1, startLine: 9, endLine: 9, kind: "bug" },
    ]);
  });
});

describe("isWalkthrough", () => {
  it("needs two or more items that link to lines in a file", () => {
    assert.equal(isWalkthrough([[{ href: "a.ts#L1" }], [], [{ href: "b.ts#L2-L3" }]]), true);
    assert.equal(isWalkthrough([[{ href: "a.ts#L1" }, { href: "b.ts#L2" }], []]), false);
    assert.equal(isWalkthrough([[{ href: "a.ts#L1" }], [{ href: "b.ts" }]]), false);
  });
});

it("numbers marks from the list's start", () => {
  const stops = walkthroughStops([[{ href: "a.ts#L1" }], [], [{ href: "a.ts#L5" }]], 3);
  assert.deepEqual(
    stops[0]?.target.marks?.map((m) => m.number),
    [3, 5],
  );
});
