/** Unit tests for shell-style path completion of launch directories and `@` mentions. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fuzzyMatch } from "../../../src/web/fuzzy-match.ts";
import {
  completePath,
  completionParent,
  mentionDir,
  type PathEntry,
  tabCompletion,
} from "../../../src/web/path-completion.ts";

const dirs = (...names: string[]): PathEntry[] => names.map((name) => ({ name, isDir: true }));
const entries = dirs(".config", "hobby", "web-agent", "web-components", "work");

describe("completionParent", () => {
  it("is the text up to the last slash, or undefined without one", () => {
    assert.equal(completionParent("~/hob"), "~/");
    assert.equal(completionParent("/usr/lo"), "/usr/");
    assert.equal(completionParent("~"), undefined);
  });
});

describe("mentionDir", () => {
  it("lists the session directory for a bare name and the typed parent otherwise", () => {
    assert.equal(mentionDir(""), ".");
    assert.equal(mentionDir("REA"), ".");
    assert.equal(mentionDir("src/we"), "src/");
    assert.equal(mentionDir("~/no"), "~/");
    assert.equal(mentionDir("../x"), "../");
    assert.equal(mentionDir("/etc/ho"), "/etc/");
  });
});

describe("completePath", () => {
  it("matches names by prefix and hides dot entries", () => {
    const names = (input: string) => completePath(input, entries).matches.map((e) => e.name);
    assert.deepEqual(names("~/w"), ["web-agent", "web-components", "work"]);
    assert.deepEqual(names("~/"), ["hobby", "web-agent", "web-components", "work"]);
    assert.deepEqual(names("~/."), [".config"]);
  });

  it("ranks names that start with the query, then contain it, then contain its letters", () => {
    const names = (input: string) =>
      completePath(
        input,
        dirs("botdepot-yapparatus", "yapparatus", "yet-another-app", "zzz"),
      ).matches.map((e) => e.name);
    assert.deepEqual(names("YAPP"), ["yapparatus", "botdepot-yapparatus", "yet-another-app"]);
    assert.equal(
      completePath("ya", dirs("botdepot-yapparatus", "yapparatus")).common,
      "yapparatus",
    );
    assert.deepEqual(fuzzyMatch("yet-another-app", "yap")?.positions, [0, 4, 13]);
  });

  it("finds the common prefix of the matches", () => {
    assert.equal(completePath("~/we", entries).common, "web-");
    assert.equal(completePath("~/x", entries).common, "");
  });
});

describe("tabCompletion", () => {
  it("completes the only match, with a slash for a directory", () => {
    assert.deepEqual(tabCompletion(completePath("~/h", entries)), {
      text: "~/hobby/",
      entry: { name: "hobby", isDir: true },
    });
    const file = { name: "README.md", isDir: false };
    assert.equal(tabCompletion(completePath("RE", [file]))?.text, "README.md");
  });

  it("extends to the common prefix when several match, including case-insensitively", () => {
    assert.deepEqual(tabCompletion(completePath("~/we", entries)), { text: "~/web-" });
    const docs = [
      { name: "GROUP-CHAT.md", isDir: false },
      { name: "GROUP-CHAT-PLAN.md", isDir: false },
    ];
    assert.deepEqual(tabCompletion(completePath("gr", docs)), { text: "GROUP-CHAT" });
  });

  it("completes a unique prefix match even when other entries fuzzy-match", () => {
    const mixed: PathEntry[] = [
      { name: "src", isDir: true },
      { name: "my-src.ts", isDir: false },
    ];
    assert.deepEqual(tabCompletion(completePath("src", mixed)), {
      text: "src/",
      entry: { name: "src", isDir: true },
    });
  });

  it("leaves fuzzy-only matches to row selection", () => {
    assert.equal(tabCompletion(completePath("obb", entries)), undefined);
  });

  it("does nothing when there is nothing to add", () => {
    assert.equal(tabCompletion(completePath("~/web-", entries)), undefined);
    assert.equal(tabCompletion(completePath("~/x", entries)), undefined);
  });
});
