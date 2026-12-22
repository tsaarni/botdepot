/** Unit tests for reading the files a finished tool call changed. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ANY_FILE, changedPaths } from "../../../../../src/web/data/files/file-changes.ts";

const target = { path: "/w/a.ts", displayPath: "a.ts", more: 0 };

describe("changedPaths", () => {
  it("names the diffs and the edited file once finished", () => {
    const call = {
      toolCallId: "1",
      title: "Edit",
      kind: "edit",
      status: "completed",
      target,
      content: [{ type: "diff" as const, path: "/w/a.ts", newText: "x" }],
    };
    assert.deepEqual(changedPaths(call), ["/w/a.ts"]);
    assert.deepEqual(changedPaths({ ...call, status: "in_progress" }), []);
  });

  it("treats a finished shell command as changing any file", () => {
    const call = { toolCallId: "2", title: "ls", kind: "execute", status: "completed" };
    assert.deepEqual(changedPaths(call), [ANY_FILE]);
  });

  it("ignores reads", () => {
    const call = { toolCallId: "3", title: "Read", kind: "read", status: "completed", target };
    assert.deepEqual(changedPaths(call), []);
  });
});
