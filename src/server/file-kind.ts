/** Detects a submitted file's artifact kind and MIME type from its content, not its name. */
import type { FileArtifactKind } from "../protocol/ws-ui.ts";

export interface DetectedFile {
  kind: FileArtifactKind;
  mimeType: string;
}

/** A format known by bytes at a fixed offset; `null` in `bytes` matches any byte. */
interface Signature {
  offset: number;
  bytes: (number | null)[];
  detected: DetectedFile;
}

/** Byte values of an ASCII string, for signatures. */
function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

const SIGNATURES: Signature[] = [
  {
    offset: 0,
    bytes: [0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a],
    detected: { kind: "image", mimeType: "image/png" },
  },
  { offset: 0, bytes: [0xff, 0xd8, 0xff], detected: { kind: "image", mimeType: "image/jpeg" } },
  { offset: 0, bytes: ascii("GIF8"), detected: { kind: "image", mimeType: "image/gif" } },
  {
    offset: 0,
    bytes: [...ascii("RIFF"), null, null, null, null, ...ascii("WEBP")],
    detected: { kind: "image", mimeType: "image/webp" },
  },
  {
    offset: 0,
    bytes: [...ascii("RIFF"), null, null, null, null, ...ascii("WAVE")],
    detected: { kind: "audio", mimeType: "audio/wav" },
  },
  { offset: 4, bytes: ascii("ftypavif"), detected: { kind: "image", mimeType: "image/avif" } },
  { offset: 4, bytes: ascii("ftypM4A"), detected: { kind: "audio", mimeType: "audio/mp4" } },
  { offset: 4, bytes: ascii("ftypqt"), detected: { kind: "video", mimeType: "video/quicktime" } },
  { offset: 4, bytes: ascii("ftyp"), detected: { kind: "video", mimeType: "video/mp4" } },
  {
    offset: 0,
    bytes: [0x1a, 0x45, 0xdf, 0xa3],
    detected: { kind: "video", mimeType: "video/webm" },
  },
  { offset: 0, bytes: ascii("OggS"), detected: { kind: "audio", mimeType: "audio/ogg" } },
  { offset: 0, bytes: ascii("fLaC"), detected: { kind: "audio", mimeType: "audio/flac" } },
  { offset: 0, bytes: ascii("ID3"), detected: { kind: "audio", mimeType: "audio/mpeg" } },
  { offset: 0, bytes: [0xff, 0xfb], detected: { kind: "audio", mimeType: "audio/mpeg" } },
  { offset: 0, bytes: ascii("%PDF-"), detected: { kind: "pdf", mimeType: "application/pdf" } },
];

function matches(data: Uint8Array, { offset, bytes }: Signature): boolean {
  if (data.length < offset + bytes.length) return false;
  return bytes.every((b, i) => b === null || data[offset + i] === b);
}

/** The start of a text document, after a byte order mark, an XML declaration, and comments. */
function textStart(data: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false })
    .decode(data.subarray(0, 4096))
    .replace(/^\uFEFF/, "")
    .replace(/^\s*<\?xml[\s\S]*?\?>/, "")
    .replace(/^(\s*<!--[\s\S]*?-->)*/, "")
    .trimStart();
}

/**
 * The kind and MIME type of `data`: known formats by their first bytes, SVG and HTML by their
 * first element; anything else is a plain `file`.
 */
export function detectFile(data: Uint8Array): DetectedFile {
  for (const signature of SIGNATURES) {
    if (matches(data, signature)) return signature.detected;
  }
  const start = textStart(data);
  if (/^(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(start)) {
    return { kind: "image", mimeType: "image/svg+xml" };
  }
  if (/^(<!DOCTYPE html[\s>]|<html[\s>])/i.test(start)) {
    return { kind: "html", mimeType: "text/html" };
  }
  return { kind: "file", mimeType: "application/octet-stream" };
}
