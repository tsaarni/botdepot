/** Unit tests for the order in which a timeline is formatted for the UI. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ServerToUiMessage, TimelineItem } from "../../../../src/protocol/ws-ui.ts";
import { Conversation, toolItemId } from "../../../../src/server/conversation/conversation.ts";
import { TimelineFormatter } from "../../../../src/server/sessions/timeline-formatter.ts";

const edit = (id: string): TimelineItem => ({
  kind: "tool_call",
  id: toolItemId(id),
  timestamp: 0,
  toolCall: {
    toolCallId: id,
    title: "Edit",
    status: "completed",
    content: [{ type: "diff", path: "a.txt", oldText: "a", newText: id }],
  },
});

describe("TimelineFormatter", () => {
  it("formats the item added last first, so a live reply goes ahead of old diffs", async () => {
    const conversation = new Conversation();
    for (const id of ["one", "two", "three"]) conversation.put(edit(id));
    const sent: ServerToUiMessage[] = [];
    const order: string[] = [];
    const formatter = new TimelineFormatter({
      sessionId: "s1",
      conversation: () => conversation,
      emit: (msg) => {
        sent.push(msg);
        if (msg.type === "timeline.block") order.push(msg.itemId);
      },
      onDiffs: (toolCallId) => order.push(toolCallId),
    });

    formatter.formatOldDiffs(conversation.items);
    await formatter.format(toolItemId("three"));
    conversation.put({ kind: "agent_message", id: "reply", timestamp: 0, text: "**Hi**" });
    void formatter.format("reply");
    while (order.length < 4) await new Promise((resolve) => setTimeout(resolve, 1));

    assert.deepEqual(order, ["three", "reply", "two", "one"]);
    const diffs = sent.flatMap((msg) => (msg.type === "timeline.diffs" ? [msg.itemId] : []));
    assert.deepEqual(diffs, ["three", "two", "one"].map(toolItemId));
  });

  it("resolves for an item that is gone from the timeline", async () => {
    const formatter = new TimelineFormatter({
      sessionId: "s1",
      conversation: () => new Conversation(),
      emit: () => assert.fail("nothing to send"),
      onDiffs: () => {},
    });
    await formatter.format("gone");
  });
});
