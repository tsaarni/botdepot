/** Unit tests for the room the timeline keeps below its last item for the dock. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  coverChanged,
  type DockRoom,
  initialDockRoom,
  promptSent,
} from "../../../src/web/dock-room.ts";

const closed: DockRoom = { cover: 60, lift: 0 };
/** Content ending at the closed dock's top edge: the reader is at the end. */
const atEnd = { contentBottom: 740, viewBottom: 800 };

describe("coverChanged", () => {
  it("scrolls by the growth when the reader is at the end", () => {
    const { state, shift } = coverChanged(closed, 200, atEnd, "open");
    assert.equal(shift, 140);
    assert.deepEqual(state, { cover: 200, lift: 140 });
  });

  it("does not scroll when the content ends above the open dock", () => {
    const { shift } = coverChanged(closed, 200, { contentBottom: 500, viewBottom: 800 }, "open");
    assert.equal(shift, 0);
  });

  it("scrolls only as far as the newly covered content needs", () => {
    const { shift } = coverChanged(closed, 200, { contentBottom: 650, viewBottom: 800 }, "open");
    assert.equal(shift, 50);
  });

  it("gives back the lift when the dock closes", () => {
    const opened = coverChanged(closed, 200, atEnd, "open").state;
    const { state, shift } = coverChanged(opened, 60, atEnd, "back");
    assert.equal(shift, -140);
    assert.deepEqual(state, closed);
  });

  it("gives back a step of the lift when the open dock shrinks", () => {
    const opened = coverChanged(closed, 200, atEnd, "open").state;
    const { state, shift } = coverChanged(opened, 168, atEnd, "open");
    assert.equal(shift, -32);
    assert.deepEqual(state, { cover: 168, lift: 108 });
  });

  it("starts from no room, and the closed hint's first measure is not a lift", () => {
    assert.equal(initialDockRoom.cover, 0);
    const { state } = coverChanged(initialDockRoom, 60, atEnd, "back");
    assert.deepEqual(state, closed);
  });
});

describe("promptSent", () => {
  it("keeps the room but closing no longer scrolls back to before the send", () => {
    const sent = promptSent(coverChanged(closed, 200, atEnd, "open").state);
    assert.deepEqual(sent, { cover: 200, lift: 0 });
    const { state, shift } = coverChanged(sent, 60, atEnd, "back");
    assert.equal(shift, 0);
    assert.deepEqual(state, closed);
  });

  it("returns the same state when there is no lift", () => {
    assert.equal(promptSent(closed), closed);
  });
});
