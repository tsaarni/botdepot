/** Unit tests for readline-style line editing: the keymap and each command's effect. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyLineCommand,
  type KeyChord,
  type LineCommand,
  lineCommand,
} from "../../../../../src/web/base/editing/line-editing.ts";

function chord(key: string, mods: Partial<KeyChord> = {}): KeyChord {
  return {
    key,
    code: `Key${key.toUpperCase()}`,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...mods,
  };
}

/** Run `command` on `text`, where `|` marks the caret; returns the text with the new caret. */
function run(command: LineCommand, marked: string, killBuffer = ""): string {
  const caret = marked.indexOf("|");
  const text = marked.replace("|", "");
  const result = applyLineCommand(command, text, caret, caret, killBuffer);
  const after = result.edit
    ? text.slice(0, result.edit.start) + result.edit.insert + text.slice(result.edit.end)
    : text;
  return `${after.slice(0, result.caret)}|${after.slice(result.caret)}`;
}

describe("lineCommand", () => {
  it("maps Ctrl keys on every platform", () => {
    assert.equal(lineCommand(chord("a", { ctrlKey: true }), false), "lineStart");
    assert.equal(lineCommand(chord("k", { ctrlKey: true }), true), "killLineEnd");
    assert.equal(lineCommand(chord("w", { ctrlKey: true }), true), "killWordBack");
  });

  it("maps Alt word keys by physical key, except on Apple platforms", () => {
    assert.equal(lineCommand(chord("∫", { altKey: true, code: "KeyB" }), false), "wordBack");
    assert.equal(lineCommand(chord("∫", { altKey: true, code: "KeyB" }), true), undefined);
    assert.equal(lineCommand(chord("Backspace", { altKey: true }), true), "killWordBack");
  });

  it("leaves other keys alone", () => {
    assert.equal(lineCommand(chord("a"), false), undefined);
    assert.equal(lineCommand(chord("a", { ctrlKey: true, shiftKey: true }), false), undefined);
    assert.equal(lineCommand(chord("a", { metaKey: true }), true), undefined);
    assert.equal(lineCommand(chord("p", { ctrlKey: true }), false), undefined);
  });
});

describe("applyLineCommand", () => {
  it("moves within the caret's line", () => {
    assert.equal(run("lineStart", "one\ntw|o"), "one\n|two");
    assert.equal(run("lineEnd", "o|ne\ntwo"), "one|\ntwo");
    assert.equal(run("charBack", "|ab"), "|ab");
    assert.equal(run("charForward", "a|b"), "ab|");
  });

  it("moves by words, skipping punctuation", () => {
    assert.equal(run("wordBack", "src/web/foo|"), "src/web/|foo");
    assert.equal(run("wordBack", "src/web/|foo"), "src/|web/foo");
    assert.equal(run("wordForward", "|  hello world"), "  hello| world");
  });

  it("kills to the line's ends and returns the killed text", () => {
    assert.equal(run("killLineEnd", "ab|cd\nef"), "ab|\nef");
    assert.equal(run("killLineEnd", "ab|\nef"), "ab|ef");
    assert.equal(run("killLineStart", "ab\ncd|ef"), "ab\n|ef");
    const result = applyLineCommand("killLineEnd", "abcd", 1, 1, "");
    assert.equal(result.killed, "bcd");
  });

  it("kills words back and forward", () => {
    assert.equal(run("killWordBack", "hello big world|"), "hello big |");
    assert.equal(run("killWordForward", "hello| big world"), "hello| world");
  });

  it("deletes characters, or the selection when there is one", () => {
    assert.equal(run("deleteCharForward", "a|bc"), "a|c");
    assert.equal(run("deleteCharBack", "ab|c"), "a|c");
    assert.equal(run("deleteCharBack", "|abc"), "|abc");
    const result = applyLineCommand("deleteCharBack", "abcd", 1, 3, "");
    assert.deepEqual(result.edit, { start: 1, end: 3, insert: "" });
  });

  it("yanks the kill buffer at the caret", () => {
    assert.equal(run("yank", "a|b", "XY"), "aXY|b");
    assert.equal(run("yank", "a|b", ""), "a|b");
  });

  it("transposes characters, or the last two at the end of a line", () => {
    assert.equal(run("transpose", "ab|cd"), "acb|d");
    assert.equal(run("transpose", "abc|"), "acb|");
    assert.equal(run("transpose", "|abc"), "|abc");
    assert.equal(run("transpose", "a\n|bc"), "a\n|bc");
  });
});
