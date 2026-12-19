/** Unit tests for shell word quoting. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shellQuote } from "../../../src/web/shell-quote.ts";

describe("shellQuote", () => {
  it("quotes words that the shell would split or expand", () => {
    assert.equal(shellQuote("--model=x"), "--model=x");
    assert.equal(shellQuote("two words"), "'two words'");
    assert.equal(shellQuote("it's"), `'it'\\''s'`);
    assert.equal(shellQuote("$HOME"), "'$HOME'");
  });
});
