/** Unit tests for detecting a submitted file's artifact kind from its content. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectFile } from "../../../../src/server/documents/file-kind.ts";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p)] : p)));

describe("detectFile", () => {
  it("knows images, media, and PDFs by their first bytes", () => {
    const cases: [Uint8Array, string, string][] = [
      [bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a, 0]), "image", "image/png"],
      [bytes([0xff, 0xd8, 0xff, 0xe0]), "image", "image/jpeg"],
      [bytes("GIF89a"), "image", "image/gif"],
      [bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 "), "image", "image/webp"],
      [bytes("RIFF", [1, 2, 3, 4], "WAVEfmt "), "audio", "audio/wav"],
      [bytes([0, 0, 0, 0x20], "ftypisom"), "video", "video/mp4"],
      [bytes([0, 0, 0, 0x20], "ftypM4A "), "audio", "audio/mp4"],
      [bytes([0x1a, 0x45, 0xdf, 0xa3, 0]), "video", "video/webm"],
      [bytes("OggS", [0]), "audio", "audio/ogg"],
      [bytes("ID3", [4, 0]), "audio", "audio/mpeg"],
      [bytes([0xff, 0xfb, 0x90, 0x44]), "audio", "audio/mpeg"],
      [bytes([0xff, 0xf3, 0x64, 0xc4]), "audio", "audio/mpeg"],
      [bytes([0xff, 0xf1, 0x50, 0x80]), "audio", "audio/aac"],
      [bytes([0xff, 0xff, 0xff, 0xff]), "file", "application/octet-stream"],
      [bytes("%PDF-1.7\n"), "pdf", "application/pdf"],
    ];
    for (const [data, kind, mimeType] of cases) {
      assert.deepEqual(detectFile(data), { kind, mimeType }, mimeType);
    }
  });

  it("knows SVG after an XML declaration and comments", () => {
    const svg = bytes(
      '<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    assert.deepEqual(detectFile(svg), { kind: "image", mimeType: "image/svg+xml" });
  });

  it("knows HTML pages by their doctype or root element", () => {
    for (const page of [
      "<!DOCTYPE html>\n<html></html>",
      "\uFEFF<!-- mockup -->\n<html lang=en>",
    ]) {
      assert.deepEqual(detectFile(bytes(page)), { kind: "html", mimeType: "text/html" }, page);
    }
  });

  it("treats anything else as a plain file", () => {
    for (const data of [bytes("<div>fragment</div>"), bytes("hello"), bytes([0])]) {
      assert.deepEqual(detectFile(data), { kind: "file", mimeType: "application/octet-stream" });
    }
  });
});
