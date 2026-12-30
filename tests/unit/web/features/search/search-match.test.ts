/** Unit tests for how a search result shows what matched. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchedText, matchRuns } from "../../../../../src/web/features/search/search-match.ts";

describe("search matches", () => {
  it("marks each word in any case, and takes the text of a pattern as it is", () => {
    const marked = (text: string, query: string) =>
      matchRuns(text, query).flatMap((run) => (run.matched ? [run.text] : []));
    assert.deepEqual(marked("Teammates of the team", "team teammates"), ["Teammates", "team"]);
    assert.deepEqual(marked("run a.b(c) or axb", "a.b(c)"), ["a.b(c)"]);
  });

  it("goes to the whole query when it is there, else to its first word there", () => {
    assert.equal(matchedText("See the Team Menu", "team  menu"), "Team Menu");
    assert.equal(matchedText("A menu for the team", "team menu"), "menu");
  });
});
