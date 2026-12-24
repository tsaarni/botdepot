import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import { parseExportArgs } from "../../../../src/server/documents/export-command.ts";
import { EXPORT_LIST, exportDocuments } from "../../../../src/server/documents/export-documents.ts";

let dir = "";
before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-export-to-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const at = (name: string) => path.join(dir, name);
function write(name: string, content: string) {
  mkdirSync(path.dirname(at(name)), { recursive: true });
  writeFileSync(at(name), content);
}
const run = (paths: string[], output: string) =>
  exportDocuments({ paths, output }, { provider: new LocalFileProvider(dir) });

describe("exportDocuments", () => {
  it("replaces an earlier export, and deletes only what that one wrote", async () => {
    write("docs/index.md", "# Home\n");
    write("docs/old/page.md", "# Old\n");
    const first = await run(["docs"], "docs/site");
    assert.match(first.text, /^Exported "docs", 2 pages, to .*docs\/site\nSize [\d.]+ KB: pages /);
    assert.equal(first.hasErrors, false);

    rmSync(at("docs/old"), { recursive: true });
    write("docs/site/mine.txt", "mine");
    write("docs/keep.txt", "keep");
    const list = JSON.parse(readFileSync(at(`docs/site/${EXPORT_LIST}`), "utf8"));
    list.files.push("../keep.txt", "gone.html");
    write(`docs/site/${EXPORT_LIST}`, JSON.stringify(list));
    const again = await run(["docs"], "docs/site");
    assert.match(
      again.text,
      /\n\nDeleted files of the earlier export:\n(- assets.*\n)*- old\/page\.html/,
    );
    assert.match(again.text, /could not be deleted:\n- \.\.\/keep\.txt: /);
    assert.doesNotMatch(again.text, /mine|gone\.html|index\.html/);
    assert.equal(again.hasErrors, true);
    assert.ok(!existsSync(at("docs/site/old")));
    assert.ok(existsSync(at("docs/keep.txt")) && existsSync(at("docs/site/mine.txt")));
    assert.ok(existsSync(at("docs/site/index.html")));

    // The refused path is off the list, and nothing is left to delete.
    const third = await run(["docs"], "docs/site");
    assert.equal(third.hasErrors, false);
    assert.doesNotMatch(third.text, /earlier export/);
  });

  it("cleans up after an export that was interrupted, which itself deletes nothing", async () => {
    write("two/a.md", "# A\n");
    write("two/b.md", "# B\n");
    await run(["two"], "two-site");
    renameSync(at("two/b.md"), at("two/c.md"));
    const provider = new LocalFileProvider(dir);
    const writeFile = provider.write.bind(provider);
    provider.write = async (file, data) => {
      if (file.includes("assets/")) throw new Error("disk full");
      return writeFile(file, data);
    };
    await assert.rejects(
      exportDocuments({ paths: ["two"], output: "two-site" }, { provider }),
      /disk full/,
    );
    assert.ok(existsSync(at("two-site/b.html")) && existsSync(at("two-site/c.html")));

    // Neither what the first export wrote nor what the interrupted one did stays.
    renameSync(at("two/c.md"), at("two/d.md"));
    assert.equal((await run(["two"], "two-site")).hasErrors, false);
    assert.ok(!existsSync(at("two-site/b.html")) && !existsSync(at("two-site/c.html")));

    // On many disks this is the new page.
    renameSync(at("two/d.md"), at("two/D.md"));
    assert.match((await run(["two"], "two-site")).text, /Not deleted, .*:\n- d\.html/);
    assert.ok(existsSync(at("two-site/D.html")));

    write(`two-site/${EXPORT_LIST}`, "{");
    await assert.rejects(run(["two"], "two-site"), /is damaged/);
  });

  it("writes nothing into a folder that no export wrote", async () => {
    write("a.md", "# A\n");
    write("other/file.txt", "x");
    await assert.rejects(run(["a.md"], "other"), /other holds files that no export wrote/);
    assert.ok(!existsSync(at(`other/${EXPORT_LIST}`)));
    await assert.rejects(run(["a.md"], "other/file.txt"), /is a file/);
    await assert.rejects(run(["a.md", "other"], "new"), /one directory alone/);
    await assert.rejects(run(["other/file.txt"], "new"), /not a \.md or \.mdx file/);
    assert.ok(!existsSync(at("new")));
  });

  it("reports what does not show as written, by document", async () => {
    write("bad.md", "# Bad\n\n![](gone.png)\n");
    write("a.md", "# A\n");
    const { text, hasErrors } = await run(["a.md", "bad.md"], "out.html");
    assert.match(text, /\n\nProblems in bad\.md:\n.*gone\.png/);
    assert.equal(hasErrors, true);
    assert.match(readFileSync(at("out.html"), "utf8"), /id="bad"/);
  });
});

it("reads the arguments of `botdepot export`", () => {
  assert.deepEqual(parseExportArgs(["a.md", "-o", "x.html", "b.md", "--title=T"]), {
    paths: ["a.md", "b.md"],
    output: "x.html",
    title: "T",
  });
  assert.throws(() => parseExportArgs(["docs"]), /Usage/);
  assert.throws(() => parseExportArgs(["docs", "-o"]), /Missing value/);
  assert.throws(() => parseExportArgs(["docs", "-x"]), /Unknown option: -x/);
});
