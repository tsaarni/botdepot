/** Unit tests for file link href and line-range parsing. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseFileLinkHref,
  parseLineRange,
  resolveLinkFromFile,
} from "../../../src/shared/file-links.ts";

describe("parseFileLinkHref", () => {
  it("parses GitHub character ranges and drops columns given on one end only", () => {
    assert.deepEqual(parseFileLinkHref("src/a.ts#L6C24-L6C44"), {
      path: "src/a.ts",
      startLine: 6,
      endLine: 6,
      startColumn: 24,
      endColumn: 44,
    });
    assert.deepEqual(parseFileLinkHref("src/a.ts#L6C24-L8C3")?.endColumn, 3);
    assert.deepEqual(parseFileLinkHref("src/a.ts#L6C24-L6"), {
      path: "src/a.ts",
      startLine: 6,
      endLine: 6,
    });
    assert.equal(parseFileLinkHref("src/a.ts#L6C30-L6C10")?.startColumn, undefined);
  });

  it("parses file:// URLs with line ranges", () => {
    assert.deepEqual(parseFileLinkHref("file:///Users/me/app/src/a.ts#L10-L25"), {
      path: "file:///Users/me/app/src/a.ts",
      startLine: 10,
      endLine: 25,
    });
  });

  it("parses workspace-relative paths with #L or :line suffixes", () => {
    assert.deepEqual(parseFileLinkHref("src/web/turns.ts#L42"), {
      path: "src/web/turns.ts",
      startLine: 42,
      endLine: 42,
    });
    assert.deepEqual(parseFileLinkHref("src/web/turns.ts:12-20"), {
      path: "src/web/turns.ts",
      startLine: 12,
      endLine: 20,
    });
    assert.deepEqual(parseFileLinkHref("~/notes.md"), {
      path: "~/notes.md",
    });
  });

  it("ignores http/https/mailto/anchor and SPA session links", () => {
    assert.equal(parseFileLinkHref("https://example.com/a.ts#L10"), null);
    assert.equal(parseFileLinkHref("http://localhost:5173/s/abc"), null);
    assert.equal(parseFileLinkHref("mailto:test@example.com"), null);
    assert.equal(parseFileLinkHref("#section-1"), null);
    assert.equal(parseFileLinkHref("/s/a8f3k2"), null);
  });

  it("decodes percent-encoding in the path and keeps a stray percent sign", () => {
    assert.deepEqual(parseFileLinkHref("a%20b.png"), { path: "a b.png" });
    assert.equal(parseFileLinkHref("100%.md")?.path, "100%.md");
    assert.equal(parseFileLinkHref("file:///a%20b.md")?.path, "file:///a%20b.md");
  });

  it("keeps a heading or figure name as the anchor", () => {
    assert.deepEqual(parseFileLinkHref("docs/a.mdx#flow--api"), {
      path: "docs/a.mdx",
      anchor: "flow--api",
    });
    assert.equal(parseFileLinkHref("docs/a.mdx#L5")?.anchor, undefined);
  });

  it("reads ?rev= before the line range without turning + into a space", () => {
    assert.deepEqual(parseFileLinkHref("src/a.go?rev=f7b263a#L773-L782"), {
      path: "src/a.go",
      startLine: 773,
      endLine: 782,
      rev: "f7b263a",
    });
    assert.equal(parseFileLinkHref("a.go?rev=v1.0+rc1")?.rev, "v1.0+rc1");
    assert.equal(parseFileLinkHref("a.go?rev=pr%2F7703")?.rev, "pr/7703");
    assert.equal(parseFileLinkHref("a.go?diff=main...pr%2F7703#L3")?.diff, "main...pr/7703");
    // Not a query of key=value pairs: part of the file name.
    assert.equal(parseFileLinkHref("what?.md")?.path, "what?.md");
  });
});

describe("parseLineRange", () => {
  it("parses single lines and ranges", () => {
    assert.deepEqual(parseLineRange("15-30"), { startLine: 15, endLine: 30 });
    assert.deepEqual(parseLineRange("L42"), { startLine: 42, endLine: 42 });
    assert.deepEqual(parseLineRange(7), { startLine: 7, endLine: 7 });
    assert.deepEqual(parseLineRange(undefined), {});
  });
});

describe("resolveLinkFromFile", () => {
  it("resolves relative links from the linking file's directory", () => {
    const from = "/home/me/app/docs/guide.md";
    assert.deepEqual(resolveLinkFromFile({ path: "notes.txt", startLine: 3 }, from), {
      path: "/home/me/app/docs/notes.txt",
      startLine: 3,
    });
    assert.equal(resolveLinkFromFile({ path: "./a.md" }, from).path, "/home/me/app/docs/a.md");
    assert.equal(
      resolveLinkFromFile({ path: "../README.md" }, from).path,
      "/home/me/app/docs/../README.md",
    );
    assert.equal(resolveLinkFromFile({ path: "/etc/hosts" }, from).path, "/etc/hosts");
    assert.equal(resolveLinkFromFile({ path: "~/x.md" }, from).path, "~/x.md");
  });

  it("keeps a relative link at the revision of the file it is in", () => {
    const from = "/home/me/app/docs/guide.md";
    assert.equal(resolveLinkFromFile({ path: "a.md" }, from, "main").rev, "main");
    assert.equal(resolveLinkFromFile({ path: "a.md", rev: "v2" }, from, "main").rev, "v2");
    assert.equal(resolveLinkFromFile({ path: "/etc/hosts" }, from, "main").rev, undefined);
  });
});
