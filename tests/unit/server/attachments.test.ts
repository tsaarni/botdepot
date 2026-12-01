/** Unit tests for ACP prompt block encoding and attachment disk persistence. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildPromptBlocks } from "../../../src/server/agent-adapter.ts";
import {
  attachmentExtension,
  attachmentMimeType,
  copyAttachment,
  readAttachment,
  writeAttachment,
} from "../../../src/server/store.ts";

describe("buildPromptBlocks", () => {
  it("encodes text, image, text resource, and pdf blob resource blocks", () => {
    const png = Buffer.from([137, 80, 78, 71]);
    const md = Buffer.from("# Title\n", "utf8");
    const pdf = Buffer.from("%PDF-1.4\n", "utf8");

    const blocks = buildPromptBlocks("Inspect these", [
      { id: "a1.png", mimeType: "image/png", name: "shot.png", data: png },
      { id: "a2.md", mimeType: "text/markdown", name: "notes.md", data: md },
      { id: "a3.pdf", mimeType: "application/pdf", name: "spec.pdf", data: pdf },
    ]);

    assert.equal(blocks.length, 4);
    assert.deepEqual(blocks[0], { type: "text", text: "Inspect these" });
    assert.deepEqual(blocks[1], {
      type: "image",
      mimeType: "image/png",
      data: png.toString("base64"),
    });
    assert.deepEqual(blocks[2], {
      type: "resource",
      resource: {
        uri: "attachment://a2.md/notes.md",
        mimeType: "text/markdown",
        text: "# Title\n",
      },
    });
    assert.deepEqual(blocks[3], {
      type: "resource",
      resource: {
        uri: "attachment://a3.pdf/spec.pdf",
        mimeType: "application/pdf",
        blob: pdf.toString("base64"),
      },
    });
  });

  it("omits empty text when attachments are present", () => {
    const blocks = buildPromptBlocks("", [
      { id: "a1.png", mimeType: "image/png", name: "shot.png", data: Buffer.from([1, 2]) },
    ]);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.type, "image");
  });
});

describe("attachment storage", () => {
  it("validates extensions and round-trips writes, reads, and copies", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "botdepot-att-"));
    const prevState = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = tmp;
    try {
      assert.equal(attachmentExtension("image/png"), "png");
      assert.equal(attachmentExtension("text/markdown"), "md");
      assert.equal(attachmentExtension("application/pdf"), "pdf");
      assert.equal(attachmentExtension("image/svg+xml"), undefined);

      assert.equal(attachmentMimeType("1234-abcd.png"), "image/png");
      assert.equal(attachmentMimeType("../escape.png"), undefined);
      assert.equal(attachmentMimeType("bad.svg"), undefined);

      const bytes = Buffer.from([1, 2, 3, 4]);
      writeAttachment("sess-1", "1111-2222.png", bytes);
      assert.deepEqual(readAttachment("sess-1", "1111-2222.png"), bytes);

      copyAttachment("sess-1", "sess-2", "1111-2222.png");
      assert.deepEqual(readAttachment("sess-2", "1111-2222.png"), bytes);
      assert.equal(readAttachment("sess-1", "missing.png"), null);
    } finally {
      if (prevState === undefined) delete process.env.XDG_STATE_HOME;
      else process.env.XDG_STATE_HOME = prevState;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
