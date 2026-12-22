/** Unit tests for which sessions count as unread. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionInfo, SessionStatus } from "../../../../../src/protocol/ws-ui.ts";
import { isSessionUnread } from "../../../../../src/web/data/state/seen-sessions.ts";

function session(status: SessionStatus, updatedAt = 2): SessionInfo {
  return {
    id: "s1",
    title: "Session",
    name: "session",
    cwd: "/work",
    displayCwd: "/work",
    command: "agent",
    args: [],
    status,
    createdAt: 1,
    updatedAt,
  };
}

describe("isSessionUnread", () => {
  it("counts an idle or failed session updated since it was seen", () => {
    assert.equal(isSessionUnread(session("idle"), null, { s1: 1 }), true);
    assert.equal(isSessionUnread(session("error"), null, { s1: 1 }), true);
  });

  it("skips a seen session and the active one", () => {
    assert.equal(isSessionUnread(session("idle"), null, { s1: 2 }), false);
    assert.equal(isSessionUnread(session("idle"), "s1", {}), false);
  });

  it("skips an ended, running, or disconnected session", () => {
    for (const status of ["ended", "running", "disconnected"] as const) {
      assert.equal(isSessionUnread(session(status), null, {}), false, status);
    }
  });
});
