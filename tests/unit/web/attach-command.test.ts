/** Unit tests for the start screen's `botdepot attach` commands. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attachCommand } from "../../../src/web/attach-command.ts";

describe("attachCommand", () => {
  const agent = { command: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] };

  it("finds the server through server.json without --connect", () => {
    assert.equal(
      attachCommand(agent),
      "botdepot attach -- npx -y @agentclientprotocol/claude-agent-acp",
    );
  });

  it("adds --connect and --auth, quoting what needs it", () => {
    assert.equal(
      attachCommand(
        { command: "my agent", args: [] },
        { url: "https://192.168.1.10:5173", auth: "tok.fp" },
      ),
      "botdepot attach --connect https://192.168.1.10:5173 --auth tok.fp -- 'my agent'",
    );
  });

  it("shows a placeholder when no agent is configured", () => {
    assert.equal(attachCommand(undefined), "botdepot attach -- <agent command>");
  });
});
