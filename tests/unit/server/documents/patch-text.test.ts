/** Unit tests for reading complete patches and the short diffs of `diff` code blocks. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { highlightPatch } from "../../../../src/server/documents/highlight.ts";
import { parseDiffBlock, parsePatchFiles } from "../../../../src/server/documents/patch-text.ts";

/** Each file as its path, whether it is numbered, and its lines. */
const read = (...rows: string[]) =>
  parseDiffBlock(`${rows.join("\n")}\n`).map((file) => [
    file.path,
    file.numbered,
    file.hunks.flatMap((hunk) => hunk.lines),
  ]);

describe("parseDiffBlock", () => {
  it("numbers a complete patch", () => {
    assert.deepEqual(read("--- a/x.ts", "+++ b/x.ts", "@@ -5 +5 @@", "-old", "+new"), [
      ["x.ts", true, ["-old", "+new"]],
    ]);
  });

  it("reads lines without hunks, with and without file names", () => {
    assert.deepEqual(read("-old", "+new"), [["", false, ["-old", "+new"]]]);
    assert.deepEqual(
      read("--- a/x.ts", "+++ b/x.ts", "-old", "+new", "--- a/y.ts", "+++ b/y.ts", "+more"),
      [
        ["x.ts", false, ["-old", "+new"]],
        ["y.ts", false, ["+more"]],
      ],
    );
  });

  it("keeps every line when hunk headers are wrong or missing for one file", () => {
    assert.deepEqual(read("@@ -1,9 +1,9 @@", "-old", "+new"), [
      ["", false, [" @@ -1,9 +1,9 @@", "-old", "+new"]],
    ]);
    assert.deepEqual(read("@@ ... @@", "-old", "+new"), [
      ["", false, [" @@ ... @@", "-old", "+new"]],
    ]);
    const mixed = read(
      ...["--- a/x.ts", "+++ b/x.ts", "+one"],
      ...["--- a/y.ts", "+++ b/y.ts", "@@ -1 +1 @@", "-old", "+new"],
    );
    assert.deepEqual(mixed[0], ["x.ts", false, ["+one"]]);
  });

  it("keeps lines without a sign whole, and removed lines that look like a file name", () => {
    assert.deepEqual(read("func a() {", "...", "", "--- old query", "+-- new query"), [
      ["", false, [" func a() {", " ...", " ", "--- old query", "+-- new query"]],
    ]);
  });

  it("leaves out git's header lines", () => {
    const git = ["diff --git a/x.ts b/x.ts", "new file mode 100644", "index 000..1a2"];
    assert.deepEqual(read(...git, "--- /dev/null", "+++ b/x.ts", "+new"), [
      ["x.ts", false, ["+new"]],
    ]);
  });

  it("is empty when nothing changes", () => {
    assert.deepEqual(read("just text", " more"), []);
  });
});

describe("parsePatchFiles", () => {
  it("is empty when a hunk has no line numbers", () => {
    assert.deepEqual(parsePatchFiles("--- a/x.ts\n+++ b/x.ts\n@@ ... @@\n-old\n+new\n"), []);
  });
});

describe("highlightPatch", () => {
  it("highlights a short diff by its file name, without line numbers", async () => {
    const [diff] = await highlightPatch(
      parseDiffBlock("--- a/x.ts\n+++ b/x.ts\n-const a = 1;\n+const a = 2;\n"),
    );
    assert.equal(diff.language, "typescript");
    assert.equal(diff.additions, 1);
    const [hunk] = diff.hunks;
    assert.equal(hunk.range, undefined);
    assert.equal(hunk.lines[0].oldLine, undefined);
    assert.ok(hunk.lines[0].tokens.some((t) => t.dark));
    assert.deepEqual(
      hunk.lines.map((l) => l.tokens.find((t) => t.change)?.content),
      ["1", "2"],
    );
  });
});
