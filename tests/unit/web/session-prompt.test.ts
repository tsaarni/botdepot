/** Unit tests for the status text the dock hint and composer placeholder show. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionStatus } from "../../../src/protocol/ws-ui.ts";
import { sessionPrompt } from "../../../src/web/session-prompt.ts";

const statuses: SessionStatus[] = [
  "connecting",
  "idle",
  "running",
  "waiting_permission",
  "waiting_input",
  "disconnected",
  "ended",
  "error",
];

describe("sessionPrompt", () => {
  it("gives every status its own hint", () => {
    const hints = statuses.map((status) => sessionPrompt(status).hint);
    assert.equal(new Set(hints).size, statuses.length);
  });

  it("tells a failed session apart from an ended one", () => {
    assert.match(sessionPrompt("ended").placeholder, /^Session ended/);
    assert.match(sessionPrompt("error").placeholder, /^Session failed/);
  });

  it("says a copy without an agent waits for one instead of having ended", () => {
    assert.match(sessionPrompt("ended", true).placeholder, /^No agent attached yet/);
    assert.match(sessionPrompt("ended", true).hint, /start one/);
    assert.equal(sessionPrompt("idle", true), sessionPrompt("idle"));
  });

  it("offers to queue a follow-up while the agent cannot take a prompt yet", () => {
    for (const status of [
      "running",
      "waiting_permission",
      "waiting_input",
      "disconnected",
    ] as const) {
      assert.match(sessionPrompt(status).hint, /queue a follow-up/);
    }
  });
});
