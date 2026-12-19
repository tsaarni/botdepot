/** Unit tests for what an archived conversation's summary records. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizeConversation } from "../../../src/server/conversation-archive.ts";

describe("summarizeConversation", () => {
  it("dates it by its own items and finds the artifacts its prompts and replies use", () => {
    const summary = summarizeConversation({
      items: [
        { kind: "notice", id: "n1", severity: "info", message: "Started", timestamp: 100 },
        {
          kind: "user_message",
          id: "u1",
          text: "Look at this",
          timestamp: 5000,
          references: [
            { kind: "diagram", diagramId: "flow", label: "Flow" },
            { kind: "diagram", diagramId: "theirs", label: "Theirs", fromSessionId: "other" },
          ],
        },
        {
          kind: "agent_message",
          id: "a1",
          text: "<Diagram id=\"arch\" />\n<Diagram id='seq' />\n![shot](artifact:shot-1)",
          timestamp: 6000,
          completedAt: 7000,
        },
      ],
      acpSessionId: "acp-1",
      canRestore: true,
      artifacts: [],
    });
    assert.equal(summary?.startedAt, 5000);
    assert.equal(summary?.endedAt, 7000);
    assert.deepEqual(summary?.artifactIds.sort(), ["arch", "flow", "seq", "shot-1"]);
  });
});
