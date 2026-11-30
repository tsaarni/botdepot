/** Unit tests for finding the composer's completion trigger at the caret. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findTrigger, triggerKey } from "../../../src/web/completion-trigger.ts";

describe("findTrigger", () => {
  it("finds a command only while the whole draft is /word and the caret is at its end", () => {
    assert.deepEqual(findTrigger("/", 1), { kind: "command", start: 0, end: 1, query: "" });
    assert.deepEqual(findTrigger("/re", 3), { kind: "command", start: 0, end: 3, query: "re" });
    assert.equal(findTrigger("/re", 1), null);
    assert.equal(findTrigger("/review ", 8), null);
    assert.equal(findTrigger("/review x", 9), null);
    assert.equal(findTrigger("hello /re", 9), null);
    assert.equal(findTrigger("", 0), null);
  });

  it("finds a mention after whitespace or at the start, up to the caret", () => {
    assert.deepEqual(findTrigger("@", 1), { kind: "mention", start: 0, end: 1, query: "" });
    assert.deepEqual(findTrigger("see @src/we", 11), {
      kind: "mention",
      start: 4,
      end: 11,
      query: "src/we",
    });
    assert.deepEqual(findTrigger("a\n@x and more", 4), {
      kind: "mention",
      start: 2,
      end: 4,
      query: "x",
    });
  });

  it("ignores an @ inside a word and a caret in the middle of a word", () => {
    assert.equal(findTrigger("me@host", 7), null);
    assert.equal(findTrigger("@src more", 2), null);
    assert.equal(findTrigger("@src more", 9), null);
  });
});

describe("triggerKey", () => {
  it("changes with the query and is null without a trigger", () => {
    assert.equal(triggerKey(null), null);
    assert.notEqual(triggerKey(findTrigger("@a", 2)), triggerKey(findTrigger("@ab", 3)));
  });
});
