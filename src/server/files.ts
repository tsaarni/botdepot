/** Session file viewer and raw streaming service backed by `SessionFileProvider` + Shiki. */
import path from "node:path";
import type { FileViewResponse } from "../protocol/rest-api.ts";
import { DEFAULT_MAX_READ_BYTES } from "../shared/host-fs.ts";
import { detectLanguage, highlightCodeLines } from "./highlight.ts";
import type { SessionFileProvider } from "./host-rpc.ts";
import { compilePlainMarkdownBlocks } from "./mdx.ts";

const MAX_TEXT_READ_BYTES = 1024 * 1024; // 1 MiB for code/text preview

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

const MEDIA_MIME: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const MARKDOWN_EXTS = new Set([".md", ".mdx", ".markdown"]);
const HTML_EXTS = new Set([".html", ".htm"]);

/**
 * Allowlist of MIME types permitted to render inline. HTML is safe here only because the raw route's
 * CSP `sandbox` (no `allow-scripts`) blocks scripts and gives the page an opaque origin.
 */
export const SAFE_INLINE_MIMES = new Set([
  ...Object.values(IMAGE_MIME),
  ...Object.values(MEDIA_MIME),
  "application/pdf",
  "text/html",
]);

export function detectMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_MIME[ext]) return IMAGE_MIME[ext];
  if (MEDIA_MIME[ext]) return MEDIA_MIME[ext];
  if (ext === ".pdf") return "application/pdf";
  if (HTML_EXTS.has(ext)) return "text/html";
  return "application/octet-stream";
}

function toBuffer(data: Uint8Array): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function isProbablyBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buf[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) suspicious += 1;
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.1;
}

export function buildRawFileUrl(sessionId: string, resolvedPath: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/file/raw?path=${encodeURIComponent(resolvedPath)}`;
}

export interface FileViewQuery {
  path: string;
  startLine?: number;
  endLine?: number;
}

export async function loadSessionFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery,
): Promise<FileViewResponse> {
  const st = await provider.stat(query.path);

  if (st.isDirectory) {
    const dir = await provider.readdir(st.resolvedPath);
    return {
      kind: "directory",
      path: dir.resolvedPath,
      displayPath: dir.displayPath,
      entries: dir.entries,
    };
  }

  const ext = path.extname(st.resolvedPath).toLowerCase();
  const rawUrl = buildRawFileUrl(sessionId, st.resolvedPath);

  if (IMAGE_MIME[ext]) {
    return {
      kind: "image",
      path: st.resolvedPath,
      displayPath: st.displayPath,
      mimeType: IMAGE_MIME[ext],
      size: st.size,
      rawUrl,
    };
  }

  if (ext === ".pdf") {
    return {
      kind: "pdf",
      path: st.resolvedPath,
      displayPath: st.displayPath,
      mimeType: "application/pdf",
      size: st.size,
      rawUrl,
    };
  }

  if (MEDIA_MIME[ext]) {
    return {
      kind: "media",
      path: st.resolvedPath,
      displayPath: st.displayPath,
      mimeType: MEDIA_MIME[ext],
      size: st.size,
      rawUrl,
    };
  }

  if (st.size > MAX_TEXT_READ_BYTES) {
    return {
      kind: "binary",
      path: st.resolvedPath,
      displayPath: st.displayPath,
      mimeType: detectMimeType(st.resolvedPath),
      size: st.size,
      rawUrl,
    };
  }

  const readRes = await provider.read(st.resolvedPath, MAX_TEXT_READ_BYTES);
  const buf = toBuffer(readRes.data);

  if (isProbablyBinary(buf)) {
    return {
      kind: "binary",
      path: readRes.resolvedPath,
      displayPath: readRes.displayPath,
      mimeType: detectMimeType(readRes.resolvedPath),
      size: readRes.size,
      rawUrl,
    };
  }

  const text = buf.toString("utf8");
  const isExcerpt = query.startLine !== undefined || query.endLine !== undefined;

  if (!isExcerpt && MARKDOWN_EXTS.has(ext)) {
    const [highlighted, compiledBlocks] = await Promise.all([
      highlightCodeLines(text, detectLanguage(readRes.resolvedPath)),
      compilePlainMarkdownBlocks(text),
    ]);
    return {
      kind: "markdown",
      path: readRes.resolvedPath,
      displayPath: readRes.displayPath,
      totalLines: highlighted.totalLines,
      truncated: highlighted.truncated,
      lines: highlighted.lines,
      compiledBlocks,
    };
  }

  if (!isExcerpt && HTML_EXTS.has(ext)) {
    const highlighted = await highlightCodeLines(text, detectLanguage(readRes.resolvedPath));
    return {
      kind: "html",
      path: readRes.resolvedPath,
      displayPath: readRes.displayPath,
      totalLines: highlighted.totalLines,
      truncated: highlighted.truncated,
      lines: highlighted.lines,
      rawUrl,
    };
  }

  const highlighted = await highlightCodeLines(text, detectLanguage(readRes.resolvedPath), {
    startLine: query.startLine,
    endLine: query.endLine,
  });

  return {
    kind: "code",
    path: readRes.resolvedPath,
    displayPath: readRes.displayPath,
    language: highlighted.language,
    totalLines: highlighted.totalLines,
    startLine: highlighted.startLine,
    endLine: highlighted.endLine,
    truncated: highlighted.truncated,
    lines: highlighted.lines,
    raw: highlighted.sliceText,
  };
}

export interface RawFilePayload {
  resolvedPath: string;
  fileName: string;
  mimeType: string;
  inlineAllowed: boolean;
  data: Buffer;
}

export async function loadSessionRawFile(
  provider: SessionFileProvider,
  rawPath: string,
): Promise<RawFilePayload> {
  const readRes = await provider.read(rawPath, DEFAULT_MAX_READ_BYTES);
  const mimeType = detectMimeType(readRes.resolvedPath);
  const inlineAllowed = SAFE_INLINE_MIMES.has(mimeType);
  return {
    resolvedPath: readRes.resolvedPath,
    fileName: path.basename(readRes.resolvedPath),
    mimeType: inlineAllowed ? mimeType : "application/octet-stream",
    inlineAllowed,
    data: toBuffer(readRes.data),
  };
}
