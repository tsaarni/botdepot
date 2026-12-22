/** Unit tests for finding the launchable agent that runs a session's command. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LaunchAgent } from "../../../../src/protocol/ws-ui.ts";
import { matchingAgent } from "../../../../src/web/data/matching-agent.ts";

const agents: LaunchAgent[] = [
  { id: "claude", name: "Claude Code", command: "npx", args: ["-y", "@a/claude"], attachEnv: {} },
  { id: "pi", name: "Pi", command: "npx", args: ["-y", "@a/pi"], attachEnv: {} },
];

describe("matchingAgent", () => {
  it("matches the command and every argument", () => {
    assert.equal(matchingAgent(agents, { command: "npx", args: ["-y", "@a/pi"] })?.id, "pi");
  });

  it("finds nothing when the arguments differ", () => {
    assert.equal(matchingAgent(agents, { command: "npx", args: ["@a/claude"] }), undefined);
    assert.equal(matchingAgent(agents, { command: "npx", args: [] }), undefined);
  });
});
