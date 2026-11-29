/** Unit tests for prompt recall in the composer. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimelineItem } from "../../../src/protocol/ws-ui.ts";
import {
  caretOnFirstLine,
  caretOnLastLine,
  promptHistory,
  stepHistory,
} from "../../../src/web/prompt-history.ts";

function prompt(id: string, text: string): TimelineItem {
  return { kind: "user_message", id, text, timestamp: 0 };
}

describe("promptHistory", () => {
  it("lists sent prompts oldest first without consecutive repeats", () => {
    const items: TimelineItem[] = [
      prompt("1", "a"),
      { kind: "agent_message", id: "2", text: "reply", timestamp: 0 },
      prompt("3", "b"),
      prompt("4", "b"),
      prompt("5", "a"),
    ];
    assert.deepEqual(promptHistory(items, []), ["a", "b", "a"]);
  });

  it("returns the previous array when the prompts are unchanged", () => {
    const prev = ["a"];
    const items: TimelineItem[] = [
      prompt("1", "a"),
      { kind: "agent_message", id: "2", text: "streaming", timestamp: 0 },
    ];
    assert.equal(promptHistory(items, prev), prev);
    assert.notEqual(promptHistory([...items, prompt("3", "b")], prev), prev);
  });
});

describe("stepHistory", () => {
  it("steps older from the draft to the newest entry and stops at the oldest", () => {
    assert.equal(stepHistory(3, null, -1), 2);
    assert.equal(stepHistory(3, 1, -1), 0);
    assert.equal(stepHistory(3, 0, -1), undefined);
    assert.equal(stepHistory(0, null, -1), undefined);
  });

  it("steps newer and returns to the draft past the newest entry", () => {
    assert.equal(stepHistory(3, 0, 1), 1);
    assert.equal(stepHistory(3, 2, 1), null);
    assert.equal(stepHistory(3, null, 1), undefined);
  });
});

describe("caret edges", () => {
  it("finds the first and last line around the caret", () => {
    const text = "one\ntwo";
    assert.equal(caretOnFirstLine(text, 2), true);
    assert.equal(caretOnFirstLine(text, 5), false);
    assert.equal(caretOnLastLine(text, 5), true);
    assert.equal(caretOnLastLine(text, 2), false);
    assert.equal(caretOnFirstLine("", 0), true);
    assert.equal(caretOnLastLine("", 0), true);
  });
});
