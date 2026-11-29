/** Unit tests for slash-command matching in the composer popup. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AvailableCommand } from "../../../src/protocol/ws-ui.ts";
import {
  commandQuery,
  completeCommand,
  matchCommands,
  pendingInputHint,
} from "../../../src/web/slash-commands.ts";

const commands: AvailableCommand[] = [
  { name: "review", description: "Review changes", inputHint: "what to review" },
  { name: "compact", description: "Compact the conversation" },
  { name: "plan", description: "Plan first" },
  { name: "clear", description: "New conversation", builtin: true },
];

describe("commandQuery", () => {
  it("returns the typed name only while the draft is a single /word", () => {
    assert.equal(commandQuery("/"), "");
    assert.equal(commandQuery("/re"), "re");
    assert.equal(commandQuery("/review "), null);
    assert.equal(commandQuery("/review x"), null);
    assert.equal(commandQuery("hello /re"), null);
    assert.equal(commandQuery(""), null);
  });
});

describe("matchCommands", () => {
  it("lists every command in the agent's order for a bare slash", () => {
    assert.deepEqual(
      matchCommands(commands, "").map((c) => c.name),
      ["review", "compact", "plan", "clear"],
    );
  });

  it("ranks prefix matches before substring matches, ignoring case", () => {
    assert.deepEqual(
      matchCommands(commands, "C").map((c) => c.name),
      ["compact", "clear"],
    );
    assert.deepEqual(
      matchCommands(commands, "a").map((c) => c.name),
      ["compact", "plan", "clear"],
    );
    assert.deepEqual(matchCommands(commands, "zz"), []);
  });
});

describe("completion", () => {
  it("completes to the name and a space, and shows the input hint until input starts", () => {
    assert.equal(completeCommand(commands[0]), "/review ");
    assert.equal(pendingInputHint(commands, "/review "), "what to review");
    assert.equal(pendingInputHint(commands, "/review x"), undefined);
    assert.equal(pendingInputHint(commands, "/compact "), undefined);
  });
});
