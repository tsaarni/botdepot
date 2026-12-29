/** Unit tests for back and forward through the file viewer's places. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  closePlace,
  openPlace,
  stepBack,
  stepForward,
} from "../../../../../src/web/data/files/file-history.ts";

const a = { path: "a.ts", startLine: 3, endLine: 5 };
const b = { path: "b.ts" };
const c = { path: "a.ts", startLine: 10, endLine: 10 };

describe("file history", () => {
  it("pushes the open place when opening another and clears forward", () => {
    const first = openPlace(a, { back: [], forward: [c] }, b);
    assert.deepEqual(first, { openFile: b, fileHistory: { back: [a], forward: [] } });
  });

  it("replaces the open place when reopening the same lines", () => {
    const again = openPlace(a, { back: [b], forward: [] }, { ...a, marks: [] });
    assert.deepEqual(again.fileHistory, { back: [b], forward: [] });
  });

  it("steps back and forward again", () => {
    const opened = openPlace(openPlace(a, undefined, b).openFile, { back: [a], forward: [] }, c);
    const back = stepBack(opened.openFile, opened.fileHistory);
    assert.deepEqual(back, { openFile: b, fileHistory: { back: [a], forward: [c] } });
    const forward = back && stepForward(back.openFile, back.fileHistory);
    assert.deepEqual(forward, { openFile: c, fileHistory: { back: [a, b], forward: [] } });
  });

  it("keeps the closed place, and takes it back when it is reopened", () => {
    const closed = closePlace(b, { back: [a], forward: [c] });
    assert.deepEqual(closed, { back: [a, b], forward: [c] });
    const again = openPlace(undefined, closed, b);
    assert.deepEqual(again, { openFile: b, fileHistory: { back: [a], forward: [c] } });
    const other = openPlace(undefined, closed, c);
    assert.deepEqual(other, { openFile: c, fileHistory: { back: [a, b], forward: [] } });
  });

  it("has no step past either end", () => {
    assert.equal(stepBack(a, { back: [], forward: [b] }), null);
    assert.equal(stepForward(a, undefined), null);
  });
});
