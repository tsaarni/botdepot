/** Unit tests for the question a permission card asks. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PermissionRequest } from "../../../../../src/protocol/ws-ui.ts";
import { permissionSummary } from "../../../../../src/web/features/dock/permission-summary.ts";

function request(fields: Partial<PermissionRequest>): PermissionRequest {
  return { requestId: "r1", title: "Tool", options: [], ...fields };
}

const target = { path: "/home/u/p/src/app.ts", displayPath: "src/app.ts", more: 0 };

describe("permissionSummary", () => {
  it("asks to run a command", () => {
    const s = permissionSummary(request({ kind: "execute", title: "ls" }), "Copilot");
    assert.deepEqual(s, { title: "Run a command?", context: "Copilot · execute" });
  });

  it("names the file of an edit and shows the server's path in the context", () => {
    const s = permissionSummary(request({ kind: "edit", toolCall: { target } }), "Copilot");
    assert.deepEqual(s, {
      title: "Edit app.ts?",
      subject: "app.ts",
      context: "Copilot · edit · src/app.ts",
    });
  });

  it("names the host of a fetch", () => {
    const s = permissionSummary(
      request({ kind: "fetch", rawInput: { url: "https://example.com/a?b" } }),
    );
    assert.deepEqual(s, { title: "Fetch example.com?", subject: "example.com", context: "fetch" });
  });

  it("falls back to the agent's title as a question", () => {
    assert.equal(
      permissionSummary(request({ kind: "edit", title: "Write file" })).title,
      "Write file?",
    );
    assert.equal(
      permissionSummary(request({ kind: "fetch", rawInput: { url: "nope" } })).title,
      "Tool?",
    );
    assert.equal(
      permissionSummary(request({ title: "Use github/search?" })).title,
      "Use github/search?",
    );
    assert.equal(permissionSummary(request({ title: "  " })).context, "");
  });
});
