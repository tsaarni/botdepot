/** Unit tests for shell-style directory completion in the launch form. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyTab, completeDir, completionParent } from "../../../src/web/dir-completion.ts";

const names = [".config", "hobby", "web-agent", "web-components", "work"];

describe("completionParent", () => {
  it("is the text up to the last slash, or undefined without one", () => {
    assert.equal(completionParent("~/hob"), "~/");
    assert.equal(completionParent("/usr/lo"), "/usr/");
    assert.equal(completionParent("~"), undefined);
  });
});

describe("completeDir", () => {
  it("matches names by prefix and hides dot directories", () => {
    assert.deepEqual(completeDir("~/w", names).matches, ["web-agent", "web-components", "work"]);
    assert.deepEqual(completeDir("~/", names).matches, [
      "hobby",
      "web-agent",
      "web-components",
      "work",
    ]);
    assert.deepEqual(completeDir("~/.", names).matches, [".config"]);
  });

  it("finds the common prefix of the matches", () => {
    assert.equal(completeDir("~/we", names).common, "web-");
    assert.equal(completeDir("~/x", names).common, "");
  });
});

describe("applyTab", () => {
  it("completes the only match with a slash", () => {
    assert.equal(applyTab(completeDir("~/h", names)), "~/hobby/");
  });

  it("extends to the common prefix when several match", () => {
    assert.equal(applyTab(completeDir("~/we", names)), "~/web-");
  });

  it("takes the chosen suggestion", () => {
    assert.equal(applyTab(completeDir("~/w", names), "work"), "~/work/");
  });

  it("does nothing when there is nothing to add", () => {
    assert.equal(applyTab(completeDir("~/web-", names)), undefined);
    assert.equal(applyTab(completeDir("~/x", names)), undefined);
  });
});
