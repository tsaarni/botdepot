/** Unit tests for the mock agent's turn plans. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkText, planTurn, stripOrientation } from "../../mock-agent/turn-plans.ts";

describe("planTurn", () => {
  it("echoes plain text with the turn and speed, and names the session on the first turn", () => {
    const steps = planTurn("hello", 1, "instant");
    assert.deepEqual(steps[0], { type: "title", title: "hello" });
    const message = steps.find((s) => s.type === "message");
    assert.match(
      message?.type === "message" ? message.text : "",
      /Echo \(instant\)[\s\S]*Turn 1 of/,
    );
    assert.equal(
      planTurn("hello", 2, "instant").some((s) => s.type === "title"),
      false,
    );
  });

  it("gives the same steps for the same prompt and turn", () => {
    assert.deepEqual(planTurn("/tools 7", 3, "slow"), planTurn("/tools 7", 3, "slow"));
  });

  it("waits for events instead of timers in its long-running commands", () => {
    assert.ok(planTurn("/forever", 2, "instant").some((s) => s.type === "tick-until-cancel"));
    assert.ok(planTurn("/until-steered", 2, "instant").some((s) => s.type === "await-steer"));
  });

  it("reads counts from arguments, with a default and a cap", () => {
    const tools = (prompt: string) =>
      planTurn(prompt, 2, "instant").filter((s) => s.type === "tool").length;
    assert.equal(tools("/tools 3"), 3);
    assert.equal(tools("/tools"), 6);
    assert.equal(tools("/tools 9999"), 100);
    const last = planTurn("/tools 5", 2, "instant")
      .filter((s) => s.type === "tool")
      .at(-1);
    assert.equal(last?.type === "tool" && last.call.status, "failed");
  });

  it("answers an unknown command with a pointer to /help", () => {
    const [step] = planTurn("/nope", 2, "instant");
    assert.match(step.type === "message" ? step.text : "", /Unknown command `\/nope`/);
  });
});

describe("stripOrientation", () => {
  it("drops the BotDepot orientation block in front of the first prompt", () => {
    const text = "[BotDepot UI Context — follow these]\nrules\n[End BotDepot UI Context]\n\nhello";
    assert.equal(stripOrientation(text), "hello");
    assert.equal(stripOrientation("hello"), "hello");
  });
});

describe("chunkText", () => {
  it("streams whole lines when instant and a few words otherwise", () => {
    assert.deepEqual(chunkText("a b\n\nc\n", "instant"), ["a b\n\n", "c\n"]);
    assert.deepEqual(chunkText("a b c", "realistic"), ["a ", "b ", "c"]);
  });
});
