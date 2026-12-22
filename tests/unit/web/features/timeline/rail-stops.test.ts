/** Unit tests for the turn rail's stops, marks, and geometry. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem } from "../../../../../src/protocol/ws-ui.ts";
import { groupTimelineIntoTurns } from "../../../../../src/shared/turns.ts";
import {
  adjacentStop,
  RAIL_GAP_PX,
  RAIL_MAX_HEIGHT_PX,
  railGap,
  railStops,
  stopIndexAt,
} from "../../../../../src/web/features/timeline/rail-stops.ts";

function tool(id: string, kind: string, status: string, diff = false): TimelineItem {
  return {
    kind: "tool_call",
    id,
    timestamp: 1,
    toolCall: {
      toolCallId: id,
      title: id,
      kind,
      status,
      content: diff ? [{ type: "diff", path: "a.ts", newText: "x" }] : undefined,
    },
  };
}

describe("railStops", () => {
  it("labels each turn by the first line of its prompt and marks errors, edits, and the running turn", () => {
    const items: TimelineItem[] = [
      { kind: "agent_message", id: "m0", text: "welcome", timestamp: 1 },
      { kind: "user_message", id: "u1", text: "fix the bug\nwith details", timestamp: 1000 },
      tool("t1", "edit", "completed", true),
      { kind: "agent_message", id: "m1", text: "done", timestamp: 1001 },
      { kind: "user_message", id: "u2", text: "run tests", timestamp: 2000 },
      tool("t2", "execute", "failed"),
      { kind: "agent_message", id: "m2", text: "failed", timestamp: 2001 },
      { kind: "user_message", id: "u3", text: "again", timestamp: 3000 },
    ];
    const stops = railStops(groupTimelineIntoTurns(items, true, "s1"));
    assert.deepEqual(
      stops.map((s) => [s.label, s.mark]),
      [
        ["Session start", undefined],
        ["fix the bug", "edit"],
        ["run tests", "error"],
        ["again", "running"],
      ],
    );
    assert.equal(stops[1]?.timestamp, 1000);
  });
});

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
