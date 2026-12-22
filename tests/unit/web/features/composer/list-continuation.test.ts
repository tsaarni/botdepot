/** Unit tests for Markdown bullet and numbered list continuation on Shift+Enter. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continueList } from "../../../../../src/web/features/composer/list-continuation.ts";

/** Run `continueList` on `marked`, where `|` marks the caret (or `[...]` a selection); returns the new marked text or `undefined`. */
function run(marked: string): string | undefined {
  const open = marked.indexOf("[");
  let text: string;
  let selStart: number;
  let selEnd: number;
  if (open >= 0) {
    const close = marked.indexOf("]", open);
    selStart = open;
    selEnd = close - 1;
    text = marked.slice(0, open) + marked.slice(open + 1, close) + marked.slice(close + 1);
  } else {
    selStart = marked.indexOf("|");
    selEnd = selStart;
    text = marked.replace("|", "");
  }
  const result = continueList(text, selStart, selEnd);
  if (!result) return undefined;
  const after = text.slice(0, result.edit.start) + result.edit.insert + text.slice(result.edit.end);
  return `${after.slice(0, result.caret)}|${after.slice(result.caret)}`;
}

describe("continueList", () => {
  it("continues bullet lists using -, *, and +", () => {
    assert.equal(run("- first|"), "- first\n- |");
    assert.equal(run("* first|"), "* first\n* |");
    assert.equal(run("+ first|"), "+ first\n+ |");
  });

  it("continues numbered lists with . and ) and increments the number", () => {
    assert.equal(run("1. first|"), "1. first\n2. |");
    assert.equal(run("9. nine|"), "9. nine\n10. |");
    assert.equal(run("1) first|"), "1) first\n2) |");
    assert.equal(run("0. zero|"), "0. zero\n1. |");
  });

  it("preserves manually typed leading whitespace", () => {
    assert.equal(run("  - nested|"), "  - nested\n  - |");
    assert.equal(run("  3. nested|"), "  3. nested\n  4. |");
  });

  it("exits the list by clearing an empty marker line", () => {
    assert.equal(run("- first\n- |"), "- first\n|");
    assert.equal(run("1. first\n2. |"), "1. first\n|");
    assert.equal(run("- |"), "|");
    assert.equal(run("- first\n-   |"), "- first\n|");
  });

  it("splits an item when the caret is in the middle or replaces a selection", () => {
    assert.equal(run("- hello |world"), "- hello \n- |world");
    assert.equal(run("1. hello [big ]world"), "1. hello \n2. |world");
    assert.equal(run("Intro\n- first|\nOutro"), "Intro\n- first\n- |\nOutro");
  });

  it("leaves non-list lines and carets before or inside the marker alone", () => {
    assert.equal(run("plain text|"), undefined);
    assert.equal(run("---|"), undefined);
    assert.equal(run("-|"), undefined);
    assert.equal(run("|- item"), undefined);
    assert.equal(run("-| item"), undefined);
    assert.equal(run("1.| item"), undefined);
    assert.equal(run("1234567890. too long|"), undefined);
  });
});
