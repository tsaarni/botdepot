/** Unit tests for the start screen's `botdepot attach` commands. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cliCommand } from "../../../../src/shared/cli-command.ts";
import { attachCommand } from "../../../../src/web/start/attach-command.ts";

describe("attachCommand", () => {
  const agent = {
    command: "npx",
    args: ["-y", "@agentclientprotocol/claude-agent-acp"],
    attachEnv: {},
  };

  it("finds the server through server.json without --connect", () => {
    assert.equal(
      attachCommand(agent),
      `${cliCommand} attach -- npx -y @agentclientprotocol/claude-agent-acp`,
    );
  });

  it("adds --connect and --auth, quoting what needs it", () => {
    assert.equal(
      attachCommand(
        { command: "my agent", args: [], attachEnv: {} },
        { url: "https://192.168.1.10:5173", auth: "tok.fp" },
      ),
      `${cliCommand} attach --connect https://192.168.1.10:5173 --auth tok.fp -- 'my agent'`,
    );
  });

  it("sets the built-in agent's env before the command", () => {
    assert.equal(
      attachCommand({
        command: "kiro-cli",
        args: ["acp", "--agent-engine", "v3"],
        attachEnv: { KIRO_TRUST_CLASSIFIER_MODE: "enforce" },
      }),
      `KIRO_TRUST_CLASSIFIER_MODE=enforce ${cliCommand} attach -- kiro-cli acp --agent-engine v3`,
    );
  });

  it("shows a placeholder when no agent is configured", () => {
    assert.equal(attachCommand(undefined), `${cliCommand} attach -- <agent command>`);
  });
});
