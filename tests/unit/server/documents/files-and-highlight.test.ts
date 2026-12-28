/** Unit tests for host-fs RPC, Shiki highlighting, unified diffs, and safe file viewing. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { bundledThemes } from "shiki";
import type { SessionFileProvider } from "../../../../src/server/base/host-rpc.ts";
import { LocalFileProvider } from "../../../../src/server/base/local-file-provider.ts";
import {
  loadArtifactFileView,
  loadSessionFileView,
  loadSessionRawFile,
} from "../../../../src/server/documents/files.ts";
import {
  computeHighlightedDiff,
  highlightCodeLines,
  KIND_BY_COLOR,
} from "../../../../src/server/documents/highlight.ts";
import { compileBlock } from "../../../../src/server/documents/markdown.ts";
import {
  decodeHostRpcResponse,
  encodeHostRpcResponse,
  handleHostRpc,
  hostGitRevision,
  hostGitShow,
  hostRead,
  hostReaddir,
  hostRemove,
  hostStat,
  hostWrite,
  MAX_HOST_FILE_BYTES,
  resolveHostPath,
} from "../../../../src/shared/host-fs.ts";

describe("host-fs RPC", () => {
  let tmpDir: string;

  before(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-hostfs-"));
    writeFileSync(
      path.join(tmpDir, "hello.ts"),
      "export const answer = 42;\nexport const ok = true;\n",
    );
    writeFileSync(path.join(tmpDir, "readme.md"), "# Title\n\nSome **bold** text.\n");
    writeFileSync(path.join(tmpDir, "page.html"), "<script>alert(1)</script>");
    writeFileSync(path.join(tmpDir, "bin.dat"), Buffer.from([0, 1, 2, 3, 0, 255]));
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("resolves file:// URLs and relative paths with displayPath", () => {
    const rel = resolveHostPath("hello.ts", tmpDir);
    assert.equal(rel.resolvedPath, path.join(tmpDir, "hello.ts"));
    assert.equal(rel.displayPath, "hello.ts");

    const fileUrl = resolveHostPath(`file://${path.join(tmpDir, "hello.ts")}`, tmpDir);
    assert.equal(fileUrl.resolvedPath, path.join(tmpDir, "hello.ts"));
    assert.equal(fileUrl.displayPath, "hello.ts");
  });

  it("handles fs.stat, fs.read, fs.readdir, ENOENT, and FILE_TOO_LARGE", async () => {
    const statRes = await handleHostRpc(
      { id: 1, method: "fs.stat", params: { path: "hello.ts" } },
      tmpDir,
    );
    assert.equal(statRes.error, undefined);
    assert.equal((statRes.result as { isFile: boolean }).isFile, true);

    const tooBig = await handleHostRpc(
      { id: 2, method: "fs.read", params: { path: "hello.ts", maxBytes: 4 } },
      tmpDir,
    );
    assert.equal(tooBig.error?.code, "FILE_TOO_LARGE");

    const missing = await handleHostRpc(
      { id: 3, method: "fs.stat", params: { path: "nope.ts" } },
      tmpDir,
    );
    assert.equal(missing.error?.code, "ENOENT");

    const dirRes = await handleHostRpc(
      { id: 4, method: "fs.readdir", params: { path: "." } },
      tmpDir,
    );
    assert.equal(dirRes.error, undefined);
    const entries = (dirRes.result as { entries: Array<{ name: string }> }).entries;
    assert.ok(entries.some((e) => e.name === "hello.ts"));
  });

  it("handles fs.write: creates parent directories, replaces files, and rejects bad or large data", async () => {
    const write = (data: unknown) =>
      handleHostRpc(
        { id: 9, method: "fs.write", params: { path: "out/a/b.svg", data } } as never,
        tmpDir,
      );
    const ok = await write(Buffer.from("<svg/>").toString("base64"));
    assert.equal((ok.result as { size: number }).size, 6);
    assert.equal(readFileSync(path.join(tmpDir, "out/a/b.svg"), "utf8"), "<svg/>");
    await write(Buffer.from("<svg></svg>").toString("base64"));
    assert.equal(readFileSync(path.join(tmpDir, "out/a/b.svg"), "utf8"), "<svg></svg>");
    assert.equal((await write(42)).error?.code, "BAD_REQUEST");
    assert.equal((await write("A".repeat(MAX_HOST_FILE_BYTES * 2))).error?.code, "FILE_TOO_LARGE");
  });

  it("handles fs.remove: deletes only regular files inside the root, and directories left empty", async () => {
    const inRoot = (name: string) => path.join(tmpDir, "rm/root", name);
    for (const dir of ["a/b", "full"]) mkdirSync(inRoot(dir), { recursive: true });
    mkdirSync(path.join(tmpDir, "rm/out"));
    for (const file of ["a/b/x", "full/x", "full/y", "../out/x"]) writeFileSync(inRoot(file), "");
    symlinkSync("../out", inRoot("out"));
    symlinkSync("full", inRoot("inside"));
    symlinkSync("../out/x", inRoot("link"));
    const remove = async (file: unknown) =>
      (
        await handleHostRpc(
          { id: 9, method: "fs.remove", params: { root: "rm/root", path: file } } as never,
          tmpDir,
        )
      ).error?.code;
    const refused = ["../out/x", "a/../../out/x", inRoot("full/y"), "out/x", "inside/y", "link"];
    for (const file of [...refused, "full", ".", "", 42])
      assert.equal(await remove(file), "BAD_REQUEST", String(file));
    assert.equal(await remove("gone/x"), "ENOENT");
    for (const file of ["../out/x", "full/y", "link"]) assert.ok(existsSync(inRoot(file)), file);

    assert.equal(await remove("a/b/x"), undefined);
    assert.equal(await remove("full/x"), undefined);
    assert.deepEqual(readdirSync(inRoot("")).sort(), ["full", "inside", "link", "out"]);
  });

  it("reads a file at a git commit, names its branch, and refuses unsafe or unknown revisions", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "botdepot-git-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
        }).trim();
      git("init", "-q", "-b", "main");
      writeFileSync(path.join(repo, "a.txt"), "first\n");
      git("add", "a.txt");
      git("commit", "-q", "-m", "one");
      const first = git("rev-parse", "HEAD");
      mkdirSync(path.join(repo, "d"));
      writeFileSync(path.join(repo, "d", "b.txt"), "in d\n");
      git("add", "d/b.txt");
      git("commit", "-q", "-m", "d");
      git("rm", "-q", "a.txt", "d/b.txt");
      git("commit", "-q", "-m", "two");
      // The directory `d` at that commit is a file on disk now.
      writeFileSync(path.join(repo, "d"), "now a file\n");
      const inDir = await hostGitShow("d/b.txt", "main~1", repo);
      assert.equal(Buffer.from(inDir.data).toString("utf8"), "in d\n");

      // The file exists only in history.
      const res = await hostGitShow("a.txt", first, repo);
      assert.equal(Buffer.from(res.data).toString("utf8"), "first\n");
      assert.equal(res.revision?.commit, first);
      assert.deepEqual(res.revision?.branches, []);
      assert.deepEqual((await hostGitShow("a.txt", "main~1", repo)).revision?.rev, "main~1");
      await assert.rejects(hostGitShow("a.txt", "main", repo), { code: "ENOENT" });

      const code = async (rev: string) =>
        (await handleHostRpc({ id: 1, method: "git.show", params: { path: "a.txt", rev } }, repo))
          .error?.code;
      assert.equal(await code("--output=/tmp/x"), "BAD_REVISION");
      assert.equal(await code("main..HEAD"), "BAD_REVISION");
      assert.equal(await code("main:a.txt"), "BAD_REVISION");
      assert.equal(await code("no-such-branch"), "REV_NOT_FOUND");
      assert.equal(
        (
          await handleHostRpc(
            { id: 2, method: "git.show", params: { path: "x", rev: "HEAD" } },
            tmpDir,
          )
        ).error?.code,
        "NOT_IN_REPO",
      );
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("shows a file's changes from the merge base, between commits, and to the file on disk", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "botdepot-diff-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
        }).trim();
      const commit = (file: string, text: string) => {
        writeFileSync(path.join(repo, file), text);
        git("add", file);
        git("commit", "-q", "-m", file);
      };
      git("init", "-q", "-b", "main");
      commit("a.txt", "one\ntwo\nthree\n");
      git("checkout", "-q", "-b", "pr");
      commit("a.txt", "one\nTWO\nthree\nfour\n");
      commit("new.txt", "fresh\n");
      git("checkout", "-q", "main");
      // main moves on; the pull request's diff still starts where the branches split.
      commit("a.txt", "zero\none\ntwo\nthree\n");
      const provider = new LocalFileProvider(repo);
      const view = (diff: string, file = "a.txt", startLine?: number, endLine?: number) =>
        loadSessionFileView("s", provider, { path: file, diff, startLine, endLine });

      const pr = await view("main...pr");
      assert.equal(pr.kind, "code");
      assert.equal(pr.diff?.status, "modified");
      assert.equal(pr.diff?.mergeBase, true);
      assert.deepEqual([pr.diff?.additions, pr.diff?.deletions], [2, 1]);
      const rows = pr.kind === "code" ? pr.lines : [];
      assert.deepEqual(
        rows.map((l) => [l.lineNumber, l.change ?? "", l.tokens.map((t) => t.content).join("")]),
        [
          [1, "", "one"],
          [0, "remove", "two"],
          [2, "add", "TWO"],
          [3, "", "three"],
          [4, "add", "four"],
        ],
      );
      // Two dots compare the commits themselves, so main's own change shows too.
      assert.equal((await view("main..pr")).diff?.deletions, 2);

      const added = await view("main...pr", "new.txt");
      assert.equal(added.diff?.status, "added");
      const deleted = await view("pr..main", "new.txt");
      assert.equal(deleted.diff?.status, "deleted");
      assert.deepEqual(
        deleted.kind === "code" ? deleted.lines.map((l) => [l.lineNumber, l.change]) : [],
        [[1, "remove"]],
      );

      writeFileSync(path.join(repo, "a.txt"), "zero\none\ntwo\nthree\nlocal\n");
      const onDisk = await view("main");
      assert.equal(onDisk.diff?.head, undefined);
      assert.equal(onDisk.diff?.additions, 1);

      // An excerpt keeps the removed lines between its numbered ones.
      const excerpt = await view("main...pr", "a.txt", 1, 2);
      assert.deepEqual(
        excerpt.kind === "code" ? excerpt.lines.map((l) => l.lineNumber) : [],
        [1, 0, 2],
      );
      // A replaced first line keeps what it replaced.
      const replaced = await view("main...pr", "a.txt", 2, 2);
      assert.deepEqual(
        replaced.kind === "code" ? replaced.lines.map((l) => l.lineNumber) : [],
        [0, 2],
      );
      await assert.rejects(view("main....pr"), { code: "BAD_REVISION" });
      await assert.rejects(view("...pr"), { code: "BAD_REVISION" });

      // A modified binary file is a change, though it has no lines to count.
      commit("b.bin", "\u0000one");
      git("checkout", "-q", "-b", "bin");
      commit("b.bin", "\u0000two");
      const binary = await view("main...bin", "b.bin");
      assert.equal(binary.kind, "binary");
      assert.equal(binary.diff?.status, "modified");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("encodes fs.read responses as binary frames and non-read responses as JSON text", async () => {
    const readRes = await handleHostRpc(
      { id: 7, method: "fs.read", params: { path: "bin.dat" } },
      tmpDir,
    );
    const encodedBinary = encodeHostRpcResponse(readRes);
    assert.ok(encodedBinary instanceof Uint8Array);

    const decoded = decodeHostRpcResponse(Buffer.from(encodedBinary), true);
    assert.equal(decoded.id, 7);
    assert.equal(decoded.error, undefined);
    const result = decoded.result as { displayPath: string; size: number; data: Uint8Array };
    assert.equal(result.displayPath, "bin.dat");
    assert.equal(result.size, 6);
    assert.deepEqual([...result.data], [0, 1, 2, 3, 0, 255]);

    const statRes = await handleHostRpc(
      { id: 8, method: "fs.stat", params: { path: "hello.ts" } },
      tmpDir,
    );
    const encodedText = encodeHostRpcResponse(statRes);
    assert.equal(typeof encodedText, "string");
    const decodedStat = decodeHostRpcResponse(Buffer.from(encodedText as string, "utf8"), false);
    assert.equal(decodedStat.id, 8);
    assert.equal((decodedStat.result as { isFile: boolean }).isFile, true);
  });

  it("loads code excerpts, plain-markdown and html previews, directories, and binaries", async () => {
    const provider: SessionFileProvider = {
      stat: async (p) => hostStat(p, tmpDir),
      read: async (p, maxBytes) => hostRead(p, tmpDir, maxBytes),
      readAt: async (p, rev, maxBytes) => hostGitShow(p, rev, tmpDir, maxBytes),
      revision: async (p, rev, mergeWith) => hostGitRevision(p, rev, tmpDir, mergeWith),
      readdir: async (p) => hostReaddir(p, tmpDir),
      write: async (p, data) => hostWrite(p, tmpDir, data),
      remove: async (root, file) => hostRemove(root, file, tmpDir),
    };

    const excerpt = await loadSessionFileView("s1", provider, {
      path: "hello.ts",
      startLine: 2,
      endLine: 2,
    });
    assert.equal(excerpt.kind, "code");
    assert.equal(excerpt.language, "typescript");
    assert.equal(excerpt.lines.length, 1);
    assert.equal(excerpt.lines[0]?.lineNumber, 2);
    assert.ok(excerpt.lines[0]?.tokens.some((t) => t.kind));

    const md = await loadSessionFileView("s1", provider, { path: "readme.md" });
    assert.equal(md.kind, "markdown");
    assert.ok(md.compiledBlocks.length >= 1);

    const html = await loadSessionFileView("s1", provider, { path: "page.html" });
    assert.equal(html.kind, "html");
    assert.match(html.rawUrl, /\/file\/raw\?path=.*page\.html$/);
    const htmlExcerpt = await loadSessionFileView("s1", provider, {
      path: "page.html",
      startLine: 1,
    });
    assert.equal(htmlExcerpt.kind, "code");

    const dir = await loadSessionFileView("s1", provider, { path: "." });
    assert.equal(dir.kind, "directory");
    assert.ok(dir.entries.length >= 4);

    const bin = await loadSessionFileView("s1", provider, { path: "bin.dat" });
    assert.equal(bin.kind, "binary");

    const rawHtml = await loadSessionRawFile(provider, "page.html");
    assert.equal(rawHtml.inlineAllowed, true);
    assert.equal(rawHtml.mimeType, "text/html");
  });
});

describe("file size limits", () => {
  it("previews large pages, and says why a larger file is not shown, on disk and at a commit", async () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "botdepot-limits-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
      const big = "<p>x</p>\n".repeat(2 ** 17);
      writeFileSync(path.join(repo, "page.html"), big);
      writeFileSync(path.join(repo, "log.txt"), big);
      writeFileSync(path.join(repo, "huge.html"), Buffer.alloc(MAX_HOST_FILE_BYTES + 1, "x"));
      writeFileSync(path.join(repo, "huge.png"), Buffer.alloc(MAX_HOST_FILE_BYTES + 1, "x"));
      git("init", "-q", "-b", "main");
      git("add", ".");
      git("commit", "-q", "-m", "files");
      const provider = new LocalFileProvider(repo);

      for (const rev of [undefined, "main"]) {
        const view = (file: string, startLine?: number) =>
          loadSessionFileView("s", provider, { path: file, rev, startLine });

        const page = await view("page.html");
        assert.ok(page.kind === "html");
        assert.match(page.rawUrl, /page\.html/);
        assert.equal(page.lines, undefined);

        for (const text of [await view("log.txt"), await view("page.html", 1)]) {
          assert.ok(text.kind === "binary");
          assert.equal(text.reason, "Too large to view as text (limit 1 MB)");
          assert.ok(text.rawUrl);
        }
        for (const file of ["huge.html", "huge.png"]) {
          const huge = await view(file);
          assert.ok(huge.kind === "binary");
          assert.equal(huge.reason, "Too large to preview (limit 10 MB)");
          assert.equal(huge.size, MAX_HOST_FILE_BYTES + 1);
          assert.equal(huge.rawUrl, undefined);
          assert.equal(huge.revision?.rev, rev);
        }
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("loadArtifactFileView", () => {
  const view = (name: string, text: string, mimeType = "application/octet-stream") =>
    loadArtifactFileView({ name, mimeType }, Buffer.from(text), "/data", {});

  it("previews CSV as a table, patches as per-file diffs, and HTML as source", async () => {
    const csv = await view("t.csv", 'a,b\n1,"x, y"\n');
    assert.equal(csv.kind, "markdown");
    assert.match(JSON.stringify(csv.compiledBlocks[0]?.tree), /"tagName":"table"/);

    const patch = await view(
      "fix.patch",
      "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n const b = 3;\n",
    );
    assert.equal(patch.kind, "patch");
    assert.equal(patch.files[0]?.path, "src/a.ts");
    assert.equal(patch.files[0]?.additions, 1);
    assert.ok(patch.files[0]?.hunks[0]?.lines.some((l) => l.tokens.some((t) => t.kind)));

    assert.equal((await view("not-a.diff", "just text\n")).kind, "code");
    assert.equal((await view("page.html", "<div>hi</div>")).kind, "code");
    assert.equal((await view("blob.bin", "\0\0\0")).kind, "binary");
  });

  it("previews a submitted HTML page, also over the text limit", async () => {
    const page = await view("m.html", `<p>${"x".repeat(2 ** 20)}</p>`, "text/html");
    assert.ok(page.kind === "html");
    assert.equal(page.rawUrl, "/data");
    assert.equal(page.lines, undefined);

    const text = await view("log.txt", "x".repeat(2 ** 20 + 1));
    assert.ok(text.kind === "binary");
    assert.equal(text.reason, "Too large to view as text (limit 1 MB)");
  });

  it("shows audio and video as a player of the data URL", async () => {
    const audio = await view("a.m4a", "\0\0", "audio/mp4");
    assert.equal(audio.kind, "media");
    assert.equal(audio.rawUrl, "/data");
  });
});

describe("highlightCodeLines & computeHighlightedDiff", () => {
  it("highlights TypeScript with dual-theme tokens and falls back on unknown langs", async () => {
    const ts = await highlightCodeLines("const n: number = 1;\n", "ts");
    assert.equal(ts.language, "typescript");
    assert.equal(ts.lines.length, 1);
    assert.ok(ts.lines[0]?.tokens.some((t) => t.content === "const" && t.kind));

    const unknown = await highlightCodeLines("plain line", "not-a-real-lang-xyz");
    assert.equal(unknown.language, "text");
    assert.equal(unknown.lines[0]?.tokens[0]?.content, "plain line");
  });

  it("computes syntax-highlighted unified diff hunks and stats", async () => {
    const diff = await computeHighlightedDiff(
      "src/app.ts",
      'const a = "old";\nconst b = 2;\n',
      'const a = "new";\nconst b = 2;\nconst c = 3;\n',
    );
    assert.equal(diff.language, "typescript");
    assert.equal(diff.isNewFile, false);
    assert.equal(diff.additions, 2);
    assert.equal(diff.deletions, 1);
    assert.equal(diff.hunks.length, 1);
    assert.ok(diff.hunks[0]?.lines.some((l) => l.type === "add" && l.tokens.some((t) => t.kind)));
  });

  it("knows the kind of every color in the theme's rules", async () => {
    const { default: rules } = await bundledThemes["github-dark-default"]();
    const colors = (rules.tokenColors ?? []).flatMap(({ settings }) => settings.foreground ?? []);
    assert.ok(colors.length > 0);
    for (const color of [...colors, rules.colors?.["editor.foreground"] ?? ""])
      assert.ok(KIND_BY_COLOR[color.toLowerCase()], `no kind for ${color}`);
  });

  it("colors a diff by what comes before its hunks", async () => {
    const text = (value: number) =>
      `/*\n${"in a comment\n".repeat(20)}let a = ${value};\n*/\nlet b;\n`;
    const { hunks } = await computeHighlightedDiff("a.ts", text(1), text(2));
    const changed = hunks[0]?.lines.filter(({ type }) => type !== "context") ?? [];
    assert.deepEqual(
      changed.map(({ type, tokens }) => [type, ...new Set(tokens.map(({ kind }) => kind))]),
      [
        ["remove", "comment"],
        ["add", "comment"],
      ],
    );
  });

  it("highlights fenced code blocks during Markdown compilation for SourceView", async () => {
    const block = await compileBlock("```ts\nconst ok = true;\n```", 0);
    const pre = block.tree.children?.[0];
    assert.equal(pre?.tagName, "pre");
    assert.equal(pre?.properties?.["data-language"], "typescript");
    assert.match(String(pre?.properties?.["data-source-lines"]), /"kind":"keyword"/);
  });
});
