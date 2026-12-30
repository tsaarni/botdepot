/** Unit tests for the part of a timeline that a browser gets at once. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem } from "../../../../src/protocol/ws-ui.ts";
import {
  type TimelineRange,
  timelineWindow,
} from "../../../../src/server/conversation/timeline-window.ts";
import { groupTimelineIntoTurns } from "../../../../src/shared/turns.ts";

type Prompt = Extract<TimelineItem, { kind: "user_message" }>;

const TURNS = 60;
const prompt = (id: string, more: Partial<Prompt> = {}): Prompt => ({
  kind: "user_message",
  id,
  text: id,
  timestamp: 1,
  ...more,
});
const reply = (id: string): TimelineItem => ({ kind: "agent_message", id, text: id, timestamp: 1 });

/** Turns of twelve items, each with a steered prompt and one to a teammate, and work after its end. */
const items = Array.from({ length: TURNS }, (_, turn): TimelineItem[] => [
  prompt(`p${turn}`),
  ...[1, 2, 3].map((n) => reply(`p${turn}-a${n}`)),
  prompt(`p${turn}-steer`, { steered: "delivered" }),
  reply(`p${turn}-b`),
  prompt(`p${turn}-guest`, { toGuests: ["mate"] }),
  ...[1, 2].map((n) => reply(`p${turn}-c${n}`)),
  { kind: "turn_end", id: `p${turn}-end`, timestamp: 1 } as TimelineItem,
  ...[1, 2].map((n) => reply(`p${turn}-late${n}`)),
]).flat();
const turnIds = (part: TimelineItem[]) =>
  groupTimelineIntoTurns(part, false, "s1").map((turn) => turn.id);
const take = (range?: TimelineRange) => timelineWindow(items, "s1", range);

describe("timelineWindow", () => {
  it("cuts between whole turns, so that the parts have the same turns as the timeline", () => {
    const newest = take();
    assert.equal(newest.items[0].id, "p39");
    assert.equal(newest.items.at(-1), items.at(-1));
    const before = take({ before: "p39" });
    assert.equal(before.items[0].id, "p18");
    const stops = (part: typeof newest) => part.unloadedTurns.map((stop) => stop.turnId);
    assert.deepEqual([...stops(newest), ...turnIds(newest.items)], turnIds(items));
    assert.deepEqual(
      [...stops(before), ...turnIds(before.items), ...turnIds(newest.items)],
      turnIds(items),
    );
    assert.deepEqual(take({ before: "p18" }).unloadedTurns, []);
  });

  it("reaches back to the turns and items asked for", () => {
    assert.equal(take({ until: ["p50", "p7-b", "gone"] }).items[0].id, "p7");
    assert.equal(take({ until: ["background-p7-late1"] }).items[0].id, "p7");
    assert.equal(take({ until: ["gone"] }).items[0].id, "p39");
  });

  it("is empty before an item that is gone, and for a jump to one", () => {
    assert.deepEqual(take({ before: "gone" }), { items: [], unloadedTurns: [] });
    const lost = take({ before: "p39", until: ["gone"] });
    assert.deepEqual(lost.items, []);
    assert.deepEqual(lost.unloadedTurns, take().unloadedTurns);
    assert.deepEqual(take({ before: "p39", until: ["p45"] }), lost);
  });
});
