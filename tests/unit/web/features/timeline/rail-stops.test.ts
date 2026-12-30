/** Unit tests for the turn rail's geometry. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adjacentStop,
  RAIL_GAP_PX,
  RAIL_MAX_HEIGHT_PX,
  railGap,
  stopIndexAt,
} from "../../../../../src/web/features/timeline/rail-stops.ts";

describe("railGap", () => {
  it("keeps few stops at the fixed gap and packs many into the maximum height", () => {
    assert.equal(railGap(1), 0);
    assert.equal(railGap(5), RAIL_GAP_PX);
    assert.equal(railGap(201) * 200, RAIL_MAX_HEIGHT_PX);
  });
});

describe("stopIndexAt", () => {
  it("snaps an offset to the nearest stop within range", () => {
    assert.equal(stopIndexAt(-30, 22, 5), 0);
    assert.equal(stopIndexAt(30, 22, 5), 1);
    assert.equal(stopIndexAt(34, 22, 5), 2);
    assert.equal(stopIndexAt(500, 22, 5), 4);
    assert.equal(stopIndexAt(10, 0, 1), 0);
  });
});

describe("adjacentStop", () => {
  it("returns to the current turn's start before stepping to the previous one", () => {
    assert.equal(adjacentStop(3, true, "previous", 5), 3);
    assert.equal(adjacentStop(3, false, "previous", 5), 2);
    assert.equal(adjacentStop(3, false, "next", 5), 4);
    assert.equal(adjacentStop(4, false, "next", 5), 4);
    assert.equal(adjacentStop(0, false, "previous", 5), 0);
  });
});
