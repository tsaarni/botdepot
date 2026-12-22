import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cliCommand } from "../../../../src/shared/cli-command.ts";
import {
  attachCommand,
  continueCommand,
  shellQuote,
} from "../../../../src/web/data/shell-commands.ts";

/** Unit tests for the shell command lines: word quoting, `attach`, and continuing a session. */

describe("shellQuote", () => {
  it("quotes words that the shell would split or expand", () => {
    assert.equal(shellQuote("--model=x"), "--model=x");
    assert.equal(shellQuote("two words"), "'two words'");
    assert.equal(shellQuote("it's"), `'it'\\''s'`);
    assert.equal(shellQuote("$HOME"), "'$HOME'");
  });
});

describe("continueCommand", () => {
  it("changes to the session's directory, then attaches with the session id and agent", () => {
    assert.equal(
      continueCommand({
        id: "ab12cd34",
        displayCwd: "~/hobby/web-agent",
        command: "agy",
        args: ["acp"],
      }),
      `cd ~/hobby/web-agent && ${cliCommand} attach --continue ab12cd34 -- agy acp`,
    );
  });

  it("keeps ~ unquoted for the shell and quotes the rest of the directory", () => {
    const base = { id: "a1", command: "agy", args: [] };
    assert.match(continueCommand({ ...base, displayCwd: "~/my repo" }), /^cd ~\/'my repo' && /);
    assert.match(continueCommand({ ...base, displayCwd: "~" }), /^cd ~ && /);
    assert.match(
      continueCommand({ ...base, displayCwd: "/srv/my app" }),
      /^cd '\/srv\/my app' && /,
    );
  });
});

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
