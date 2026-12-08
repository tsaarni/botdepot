/** Unit tests for the command that continues an ended session. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cliCommand } from "../../../src/shared/cli-command.ts";
import { continueCommand, shellQuote } from "../../../src/web/continue-command.ts";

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

  it("quotes words that the shell would split or expand", () => {
    assert.equal(shellQuote("--model=x"), "--model=x");
    assert.equal(shellQuote("two words"), "'two words'");
    assert.equal(shellQuote("it's"), `'it'\\''s'`);
    assert.equal(shellQuote("$HOME"), "'$HOME'");
  });
});
