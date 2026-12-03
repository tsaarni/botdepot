/** Unit tests for the mock agent's turn plans. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  planTurn,
  streamChunks,
  stripInstructions,
  tokenize,
} from "../../mock-agent/turn-plans.ts";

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

describe("stripInstructions", () => {
  it("drops the BotDepot instructions block in front of the first prompt", () => {
    const text = "[BotDepot UI Context — follow these]\nrules\n[End BotDepot UI Context]\n\nhello";
    assert.equal(stripInstructions(text), "hello");
    assert.equal(stripInstructions("hello"), "hello");
  });
});

describe("streamChunks", () => {
  it("streams whole lines when instant", () => {
    assert.deepEqual(streamChunks("a b\n\nc\n", "instant"), [
      { text: "a b\n\n", pauseMs: 0 },
      { text: "c\n", pauseMs: 0 },
    ]);
  });

  it("streams model-like token bursts that rebuild the text and repeat exactly", () => {
    const text = "Paragraph 1 of 40. The mock writes fixed, deterministic text.\n\n";
    const chunks = streamChunks(text, "realistic");
    assert.equal(chunks.map((c) => c.text).join(""), text);
    assert.ok(chunks.length > 4 && chunks.length < tokenize(text).length);
    assert.ok(chunks.every((c) => c.pauseMs > 0));
    assert.deepEqual(streamChunks(text, "realistic"), chunks);
  });

  it("tokenizes words with their leading space and splits long words", () => {
    assert.deepEqual(tokenize("Hi, deterministic 2024."), [
      "Hi",
      ",",
      " dete",
      "rmin",
      "isti",
      "c",
      " 202",
      "4",
      ".",
    ]);
  });
});
