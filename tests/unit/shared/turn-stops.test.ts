/** Unit tests for the short form of turns: their labels and marks. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem } from "../../../src/protocol/ws-ui.ts";
import { turnStops } from "../../../src/shared/turn-stops.ts";
import { groupTimelineIntoTurns } from "../../../src/shared/turns.ts";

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

describe("turnStops", () => {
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
    const stops = turnStops(groupTimelineIntoTurns(items, true, "s1"), "s1");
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
