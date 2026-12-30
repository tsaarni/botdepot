/** Unit tests for the text search over conversations. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem } from "../../../../src/protocol/ws-ui.ts";
import {
  findHits,
  searchTexts,
  searchWords,
} from "../../../../src/server/conversation/conversation-search.ts";

const edit = (id: string, path: string): TimelineItem => ({
  kind: "tool_call",
  id,
  timestamp: 1,
  toolCall: {
    toolCallId: id,
    title: id,
    status: "completed",
    content: [{ type: "diff", path, newText: "secret" }],
  },
});

const items: TimelineItem[] = [
  { kind: "user_message", id: "p1", text: "Where is\nthe Team menu?", timestamp: 1 },
  { kind: "agent_thought", id: "t1", text: "The team menu…", timestamp: 1 },
  edit("e1", "/work/team-menu.tsx"),
  edit("e2", "/work/team-menu.tsx"),
  {
    kind: "tool_call",
    id: "c1",
    timestamp: 1,
    toolCall: { toolCallId: "c1", title: "Run", status: "failed", command: "rg menu src/team" },
  },
  {
    kind: "agent_message",
    id: "r1",
    text: "The **team** `menu` is in [a file](src/web/hidden.tsx).",
    timestamp: 1,
  },
];
const find = (query: string) => findHits(searchTexts(items), searchWords(query));

describe("conversation search", () => {
  it("finds all words in any order in prompts, replies, commands, and edited files, newest first", () => {
    assert.deepEqual(
      find("MENU  team").hits.map(({ itemId, kind }) => [itemId, kind]),
      [
        ["r1", "reply"],
        ["c1", "command"],
        ["e2", "file"],
        ["p1", "prompt"],
      ],
    );
    assert.equal(find("team menu is").hits[0].snippet, "The team menu is in a file.");
    for (const absent of ["secret", "hidden", "menu elsewhere"])
      assert.equal(find(absent).total, 0, absent);
  });

  it("counts the hits over the limit, and cuts a long text around the match", () => {
    const many = Array.from({ length: 12 }, (_, i) => edit(`e${i}`, `/work/${i}.ts`));
    const { hits, total } = findHits(searchTexts(many), ["work"]);
    assert.deepEqual([hits.length, total, hits[0].itemId], [10, 12, "e11"]);
    const text = `${"before ".repeat(100)}needle${" after".repeat(100)}`;
    const long = searchTexts([{ kind: "user_message", id: "p", text, timestamp: 1 }]);
    const { snippet } = findHits(long, ["needle"]).hits[0];
    assert.match(snippet, /^…before .*needle after.*…$/);
    assert.ok(snippet.length < 250);
  });
});
