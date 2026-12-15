/** Unit tests for finding the composer's completion trigger at the caret. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findTrigger,
  leadingMentionHandles,
  triggerKey,
} from "../../../src/web/completion-trigger.ts";

describe("findTrigger", () => {
  it("finds a command only while the whole draft is /word and the caret is at its end", () => {
    assert.deepEqual(findTrigger("/", 1), { kind: "command", start: 0, end: 1, query: "" });
    assert.deepEqual(findTrigger("/re", 3), { kind: "command", start: 0, end: 3, query: "re" });
    assert.equal(findTrigger("/re", 1), null);
    assert.equal(findTrigger("/review ", 8), null);
    assert.equal(findTrigger("/review x", 9)?.kind, "path");
    assert.equal(findTrigger("hello /re", 9)?.kind, "path");
    assert.equal(findTrigger("", 0), null);
  });

  it("finds a mention after whitespace or at the start, up to the caret", () => {
    assert.deepEqual(findTrigger("@", 1), { kind: "mention", start: 0, end: 1, query: "" });
    assert.deepEqual(findTrigger("@r", 2), { kind: "mention", start: 0, end: 2, query: "r" });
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
    assert.equal(findTrigger("me@host", 7)?.kind, "path");
    assert.equal(findTrigger("@src more", 2), null);
    assert.equal(findTrigger("@src more", 9)?.kind, "path");
  });

  it("finds command_arg triggers for /invite and /uninvite", () => {
    assert.deepEqual(findTrigger("/invite ", 8), {
      kind: "command_arg",
      command: "invite",
      start: 8,
      end: 8,
      query: "",
    });
    assert.deepEqual(findTrigger("/invite rev", 11), {
      kind: "command_arg",
      command: "invite",
      start: 8,
      end: 11,
      query: "rev",
    });
    assert.deepEqual(findTrigger("/uninvite @r", 12), {
      kind: "command_arg",
      command: "uninvite",
      start: 10,
      end: 12,
      query: "@r",
    });
    assert.equal(findTrigger("/invite c3f901a4 reviewer", 25)?.kind, "path");
  });

  it("finds path triggers for any word at the caret while keeping leading /command", () => {
    assert.deepEqual(findTrigger("see ./src/we", 12), {
      kind: "path",
      start: 4,
      end: 12,
      query: "./src/we",
    });
    assert.deepEqual(findTrigger("../other", 8), {
      kind: "path",
      start: 0,
      end: 8,
      query: "../other",
    });
    assert.deepEqual(findTrigger("check ~/te", 10), {
      kind: "path",
      start: 6,
      end: 10,
      query: "~/te",
    });
    assert.deepEqual(findTrigger("see /etc/ho", 11), {
      kind: "path",
      start: 4,
      end: 11,
      query: "/etc/ho",
    });
    assert.deepEqual(findTrigger("/tmp/load", 9), {
      kind: "path",
      start: 0,
      end: 9,
      query: "/tmp/load",
    });
    assert.deepEqual(findTrigger("open src/we", 11), {
      kind: "path",
      start: 5,
      end: 11,
      query: "src/we",
    });
    assert.deepEqual(findTrigger("read pack", 9), {
      kind: "path",
      start: 5,
      end: 9,
      query: "pack",
    });
    assert.equal(findTrigger("see https://example.com", 23), null);
    assert.equal(findTrigger("read ", 5), null);
  });
});

describe("leadingMentionHandles", () => {
  it("finds linked guests mentioned at the start of the prompt", () => {
    const linked = new Set(["reviewer", "frontend"]);
    assert.deepEqual(leadingMentionHandles("@reviewer @frontend Check", linked), [
      "reviewer",
      "frontend",
    ]);
    assert.deepEqual(leadingMentionHandles("Check @reviewer", linked), []);
  });
});

describe("triggerKey", () => {
  it("changes with the query and is null without a trigger", () => {
    assert.equal(triggerKey(null), null);
    assert.notEqual(triggerKey(findTrigger("@a", 2)), triggerKey(findTrigger("@ab", 3)));
  });
});
