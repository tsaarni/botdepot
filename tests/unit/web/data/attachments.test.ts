/** Unit tests for browser attachment MIME normalization and picker accept string helpers. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attachmentUrl,
  filePickerAccept,
  resolveFileMimeType,
} from "../../../../src/web/data/attachments.ts";

describe("resolveFileMimeType", () => {
  it("keeps standard MIME types and normalizes legacy aliases", () => {
    assert.equal(resolveFileMimeType({ name: "shot.png", type: "image/png" }), "image/png");
    assert.equal(resolveFileMimeType({ name: "photo.jpg", type: "image/jpg" }), "image/jpeg");
    assert.equal(
      resolveFileMimeType({ name: "README.md", type: "text/x-markdown; charset=utf-8" }),
      "text/markdown",
    );
  });

  it("falls back to filename extension when browser omits or generalizes MIME type", () => {
    assert.equal(resolveFileMimeType({ name: "notes.md", type: "" }), "text/markdown");
    assert.equal(
      resolveFileMimeType({ name: "spec.pdf", type: "application/octet-stream" }),
      "application/pdf",
    );
    assert.equal(resolveFileMimeType({ name: "log.txt", type: "" }), "text/plain");
    assert.equal(resolveFileMimeType({ name: "clip.webp", type: "" }), "image/webp");
  });
});

describe("filePickerAccept & attachmentUrl", () => {
  it("adds .md alongside text/markdown and encodes URL segments", () => {
    assert.equal(filePickerAccept(["image/png", "text/markdown"]), "image/png,text/markdown,.md");
    assert.equal(
      attachmentUrl("s/1", "abc-123.png"),
      "/api/sessions/s%2F1/attachments/abc-123.png",
    );
  });
});
