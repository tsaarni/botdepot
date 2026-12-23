/** Unit tests for what an archived conversation's summary records, and deleting archives. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  artifactsDir,
  attachmentPath,
  sessionDir,
  writeArtifact,
  writeAttachment,
} from "../../../../src/server/base/session-files.ts";
import { Conversation } from "../../../../src/server/conversation/conversation.ts";
import {
  type ConversationSummary,
  deleteConversations,
  listConversations,
  summarizeConversation,
} from "../../../../src/server/conversation/conversation-archive.ts";
import { withTempEnvDir } from "../temp-env.ts";

describe("summarizeConversation", () => {
  it("dates it by its own items and finds the artifacts its prompts and replies use", () => {
    const conversation = new Conversation();
    conversation.items.push(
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
    );
    const summary = summarizeConversation("s1", conversation, [], true);
    assert.equal(summary?.startedAt, 5000);
    assert.equal(summary?.endedAt, 7000);
    assert.deepEqual(summary?.artifactIds.sort(), ["arch", "flow", "seq", "shot-1"]);
  });
});

describe("deleteConversations", () => {
  it("removes only the files no remaining or current conversation uses", () =>
    withTempEnvDir("BOTDEPOT_STATE_DIR", () => {
      const dir = path.join(sessionDir("s1"), "conversations");
      mkdirSync(dir, { recursive: true });
      const archive = (id: string, attachmentIds: string[], artifactIds: string[]) => {
        const summary: ConversationSummary = {
          id,
          startedAt: 1,
          endedAt: 2,
          prompts: 1,
          canRestore: false,
          attachmentIds,
          artifactIds,
        };
        writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(summary));
        writeFileSync(path.join(dir, `${id}.jsonl`), "");
      };
      const old = "00000000-0000-4000-8000-000000000001";
      const kept = "00000000-0000-4000-8000-000000000002";
      archive(old, ["0a.png", "0b.png", "0c.png"], ["d-only", "d-shared", "d-current"]);
      archive(kept, ["0b.png"], ["d-shared"]);
      for (const id of ["0a.png", "0b.png", "0c.png"]) {
        writeAttachment("s1", id, new Uint8Array([1]));
      }
      for (const id of ["d-only", "d-shared", "d-current"]) {
        writeArtifact("s1", { kind: "diagram", id, rev: 1, updatedAt: 1 } as never);
      }

      const removed = deleteConversations("s1", [old, "not-an-archive"], {
        attachmentIds: ["0c.png"],
        artifactIds: ["d-current"],
      });

      assert.deepEqual(removed, ["d-only"]);
      assert.deepEqual(
        listConversations("s1").map((c) => c.id),
        [kept],
      );
      assert.equal(existsSync(path.join(dir, `${old}.jsonl`)), false);
      assert.equal(existsSync(attachmentPath("s1", "0a.png")), false);
      assert.equal(existsSync(attachmentPath("s1", "0b.png")), true);
      assert.equal(existsSync(attachmentPath("s1", "0c.png")), true);
      assert.equal(existsSync(path.join(artifactsDir("s1"), "d-only.json")), false);
      assert.equal(existsSync(path.join(artifactsDir("s1"), "d-shared.json")), true);
      assert.equal(existsSync(path.join(artifactsDir("s1"), "d-current.json")), true);
    }));
});
