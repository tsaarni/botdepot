/** Unit tests for the files that the quick-open list finds in a conversation. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ArtifactEntry,
  MarkdownNode,
  TimelineItem,
} from "../../../../../src/protocol/ws-ui.ts";
import { itemsToShow } from "../../../../../src/web/data/items-to-show.ts";
import {
  fileId,
  inWorkspace,
  rangeOf,
  sessionFiles,
} from "../../../../../src/web/features/files/session-files.ts";

const dir = { cwd: "/home/me/work", displayCwd: "~/work" };

const node = (tagName: string, properties: Record<string, unknown>): MarkdownNode => ({
  type: "element",
  tagName,
  properties,
});

const reply = (id: string, children: MarkdownNode[], from?: string): TimelineItem => ({
  kind: "agent_message",
  id,
  text: "",
  blocks: [{ key: id, index: 0, source: "", tree: { type: "root", children } }],
  timestamp: 0,
  ...(from ? { from: { sessionId: from, name: `@${from}` } } : {}),
});

const edit = (id: string, path: string, call = {}): TimelineItem => ({
  kind: "tool_call",
  id,
  toolCall: {
    toolCallId: id,
    title: "Edit",
    kind: "edit",
    status: "completed",
    startedAt: 0,
    content: [{ type: "diff", path, newText: "" }],
    ...call,
  } as Extract<TimelineItem, { kind: "tool_call" }>["toolCall"],
  timestamp: 0,
});

const list = (items: TimelineItem[]) =>
  sessionFiles({ id: "s", items, ...dir }, (_owner, id) =>
    id === "page" ? ({ id, file: { name: "page.html" } } as ArtifactEntry) : undefined,
  );

describe("files of a session", () => {
  it("names a path the same however it is written", () => {
    for (const path of ["/home/me/work/a/b.ts", "~/work/a/b.ts", "./a/b.ts", "a/b.ts"])
      assert.equal(inWorkspace(path, dir), "a/b.ts");
    assert.equal(inWorkspace("file:///home/me/work/a/b.ts", dir), "a/b.ts");
    for (const path of ["/home/me/work/", "~/work", ".", "./"])
      assert.equal(inWorkspace(path, dir), "");
    for (const path of ["../x.ts", "/home/me/worker/x.ts", ".env", "/"])
      assert.equal(inWorkspace(path, dir), path);
  });

  it("lists each file once, the latest first, with the lines that replies point at", () => {
    const files = list([
      edit("t1", "/home/me/work/a.ts"),
      reply("r1", [
        node("a", { href: "a.ts#L3-L5" }),
        node("a", { href: "b.ts" }),
        node("a", { href: "https://example.com" }),
        node("a", { href: "docs/" }),
      ]),
      reply("r2", [
        node("a", { href: "a.ts#L3-L5" }),
        node("Excerpt", { path: "a.ts", lines: "9" }),
      ]),
    ]);
    assert.deepEqual(
      files.map((f) => [f.target.path, f.written, f.places.map(rangeOf), f.itemId]),
      [
        ["/home/me/work/a.ts", true, ["L3–5", "L9"], "r2"],
        ["b.ts", false, [], "r1"],
      ],
    );
  });

  it("lists only the edits that were made", () => {
    const target = { path: "/home/me/work/b.ts", displayPath: "b.ts", more: 0 };
    const files = list([
      edit("t1", "a.ts", { status: "failed" }),
      edit("t2", "", { content: [], target }),
      edit("t3", "c.ts", { kind: "delete" }),
    ]);
    assert.deepEqual(
      files.map((f) => f.target.path),
      ["/home/me/work/b.ts"],
    );
  });

  it("goes to the run of tool calls or the reply of the same turn", () => {
    const prompt = (id: string): TimelineItem => ({
      kind: "user_message",
      id,
      text: "",
      timestamp: 0,
    });
    const items = [
      ...[prompt("p1"), reply("n1", []), edit("t1", "a"), edit("t2", "b"), reply("r1", [])],
      ...[prompt("p2"), reply("r2", [])],
    ];
    assert.deepEqual(itemsToShow(items, "t2"), ["t2", "t1", "n1", "p1"]);
    assert.deepEqual(itemsToShow(items, "n1"), ["n1", "p1"]);
  });

  it("keeps revisions, submitted files, and the files of teammates apart", () => {
    const files = list([
      reply("r1", [node("a", { href: "a.ts" }), node("a", { href: "a.ts?rev=main" })]),
      reply("r2", [node("a", { href: "artifact:page" }), node("a", { href: "artifact:gone" })]),
      reply("r3", [node("a", { href: "a.ts" })], "mate"),
    ]);
    assert.deepEqual(
      files.map((f) => [f.target.path, f.target.rev, f.target.artifactId, f.owner]),
      [
        ["a.ts", undefined, undefined, "@mate"],
        ["page.html", undefined, "page", undefined],
        ["a.ts", "main", undefined, undefined],
        ["a.ts", undefined, undefined, undefined],
      ],
    );
    assert.equal(new Set(files.map((f) => fileId(f.target, dir))).size, 4);
  });
});
