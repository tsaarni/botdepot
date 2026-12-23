/** Unit tests for the file a tool call touches, as shown beside its title. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolCallState } from "../../../../src/protocol/ws-ui.ts";
import { toolCallTarget } from "../../../../src/server/conversation/tool-call-target.ts";

const cwd = "/home/u/proj";
const home = "/home/u";

function call(fields: Partial<ToolCallState>): ToolCallState {
  return { toolCallId: "t", title: "Read File", status: "completed", ...fields };
}

describe("toolCallTarget", () => {
  it("resolves absolute, relative, and outside-cwd locations on the session's host", () => {
    assert.deepEqual(
      toolCallTarget(call({ locations: [{ path: "/home/u/proj/src/a.ts" }] }), cwd, home),
      {
        path: "/home/u/proj/src/a.ts",
        displayPath: "src/a.ts",
        more: 0,
      },
    );
    assert.equal(
      toolCallTarget(call({ locations: [{ path: "src/a.ts", line: 3 }] }), cwd, home)?.displayPath,
      "src/a.ts",
    );
    assert.equal(
      toolCallTarget(call({ locations: [{ path: "/home/u/notes.md" }] }), cwd, home)?.displayPath,
      "~/notes.md",
    );
  });

  it("counts distinct files and keeps the line only for a single location", () => {
    const one = toolCallTarget(call({ locations: [{ path: "a.ts", line: 3 }] }), cwd, home);
    assert.equal(one?.line, 3);
    const same = toolCallTarget(
      call({
        locations: [
          { path: "a.ts", line: 3 },
          { path: "/home/u/proj/a.ts", line: 9 },
        ],
      }),
      cwd,
      home,
    );
    assert.equal(same?.line, undefined);
    assert.equal(same?.more, 0);
    const many = toolCallTarget(
      call({ locations: [{ path: "a.ts" }, { path: "b.ts" }, { path: "c.ts" }] }),
      cwd,
      home,
    );
    assert.equal(many?.more, 2);
  });

  it("falls back to diff paths, which may be file URIs, and names nothing without files", () => {
    const edit = call({
      content: [{ type: "diff", path: "file:///home/u/proj/b.ts", newText: "x" }],
    });
    assert.equal(toolCallTarget(edit, cwd, home)?.displayPath, "b.ts");
    assert.equal(toolCallTarget(call({ title: "Run Command" }), cwd, home), undefined);
  });
});
