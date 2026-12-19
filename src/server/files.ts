/** Session file viewer and raw streaming service backed by `SessionFileProvider` + Shiki. */
import path from "node:path";
import { type FileViewResponse, sessionFileUrl } from "../protocol/rest-api.ts";
import { MAX_HOST_FILE_BYTES } from "../shared/host-fs.ts";
import { delimitedToMarkdown } from "./delimited-table.ts";
import { detectLanguage, highlightCodeLines, highlightPatch } from "./highlight.ts";
import type { SessionFileProvider } from "./host-rpc.ts";
import { compileFileMarkdownBlocks } from "./mdx.ts";

const MAX_TEXT_READ_BYTES = 1024 * 1024;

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
const TABLE_DELIMITERS: Record<string, string> = { ".csv": ",", ".tsv": "\t" };
const PATCH_EXTS = new Set([".diff", ".patch"]);
const HTML_EXTS = new Set([".html", ".htm"]);

/**
 * Allowlist of MIME types permitted to render inline. HTML is safe here only because the raw route's
 * CSP `sandbox` (no `allow-scripts`) blocks scripts and gives the page an opaque origin.
 */
const SAFE_INLINE_MIMES = new Set([
  ...Object.values(IMAGE_MIME),
  ...Object.values(MEDIA_MIME),
  "application/pdf",
  "text/html",
]);

function detectMimeType(filePath: string): string {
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

interface FileViewQuery {
  path: string;
  startLine?: number;
  endLine?: number;
  /** Show the file as it is at this git commit instead of on disk. */
  rev?: string;
}

/**
 * The view of a session file on its host, or, with `query.rev`, of the file at that git commit
 * (with `revision` set). Throws the provider's `HostFsError` when it cannot be read.
 */
export async function loadSessionFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery,
): Promise<FileViewResponse> {
  if (query.rev) return loadRevisionFileView(sessionId, provider, { ...query, rev: query.rev });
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
  const rawUrl = sessionFileUrl(sessionId, st.resolvedPath);
  const file = { path: st.resolvedPath, displayPath: st.displayPath, size: st.size, rawUrl };
  if (IMAGE_MIME[ext]) return { kind: "image", mimeType: IMAGE_MIME[ext], ...file };
  if (ext === ".pdf") return { kind: "pdf", mimeType: "application/pdf", ...file };
  if (MEDIA_MIME[ext]) return { kind: "media", mimeType: MEDIA_MIME[ext], ...file };
  if (st.size > MAX_TEXT_READ_BYTES) {
    return { kind: "binary", mimeType: detectMimeType(st.resolvedPath), ...file };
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

  return textFileView(
    readRes.resolvedPath,
    readRes.displayPath,
    buf.toString("utf8"),
    rawUrl,
    query,
  );
}

/** The view of a file as it is at the commit `query.rev`. */
async function loadRevisionFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery & { rev: string },
): Promise<FileViewResponse> {
  const res = await provider.readAt(query.path, query.rev, MAX_HOST_FILE_BYTES);
  const revision = res.revision;
  const ext = path.extname(res.resolvedPath).toLowerCase();
  // Pin the raw bytes to the commit resolved here, since a branch may move before they load.
  const rawUrl = sessionFileUrl(sessionId, res.resolvedPath, revision?.commit ?? query.rev);
  const file = { path: res.resolvedPath, displayPath: res.displayPath, size: res.size, rawUrl };
  const at = revision ? { revision } : {};
  if (IMAGE_MIME[ext]) return { kind: "image", mimeType: IMAGE_MIME[ext], ...file, ...at };
  if (ext === ".pdf") return { kind: "pdf", mimeType: "application/pdf", ...file, ...at };
  if (MEDIA_MIME[ext]) return { kind: "media", mimeType: MEDIA_MIME[ext], ...file, ...at };
  const buf = toBuffer(res.data);
  if (buf.length > MAX_TEXT_READ_BYTES || isProbablyBinary(buf)) {
    return { kind: "binary", mimeType: detectMimeType(res.resolvedPath), ...file, ...at };
  }
  const view = await textFileView(
    res.resolvedPath,
    res.displayPath,
    buf.toString("utf8"),
    rawUrl,
    query,
  );
  return { ...view, ...at };
}

/**
 * The view of a text file, picked by extension for the whole file: Markdown (with MDX components
 * in `.mdx`), CSV/TSV as a table, a patch as diffs, and HTML (when `rawUrl` can show it inline);
 * else highlighted code.
 */
async function textFileView(
  filePath: string,
  displayPath: string,
  text: string,
  rawUrl: string | undefined,
  query: Omit<FileViewQuery, "path">,
): Promise<FileViewResponse> {
  const ext = path.extname(filePath).toLowerCase();
  const isExcerpt = query.startLine !== undefined || query.endLine !== undefined;
  const delimiter = TABLE_DELIMITERS[ext];

  if (!isExcerpt && PATCH_EXTS.has(ext)) {
    const [highlighted, files] = await Promise.all([
      highlightCodeLines(text, detectLanguage(filePath)),
      highlightPatch(text),
    ]);
    if (files.length > 0) {
      return {
        kind: "patch",
        path: filePath,
        displayPath,
        totalLines: highlighted.totalLines,
        lines: highlighted.lines,
        files,
      };
    }
  }

  if (!isExcerpt && (delimiter || MARKDOWN_EXTS.has(ext))) {
    const [highlighted, compiledBlocks] = await Promise.all([
      highlightCodeLines(text, detectLanguage(filePath)),
      delimiter
        ? compileFileMarkdownBlocks(delimitedToMarkdown(text, delimiter), "md")
        : compileFileMarkdownBlocks(text, ext === ".mdx" ? "mdx" : "md"),
    ]);
    return {
      kind: "markdown",
      path: filePath,
      displayPath: displayPath,
      totalLines: highlighted.totalLines,
      lines: highlighted.lines,
      compiledBlocks,
    };
  }

  if (!isExcerpt && rawUrl && HTML_EXTS.has(ext)) {
    const highlighted = await highlightCodeLines(text, detectLanguage(filePath));
    return {
      kind: "html",
      path: filePath,
      displayPath: displayPath,
      totalLines: highlighted.totalLines,
      lines: highlighted.lines,
      rawUrl,
    };
  }

  const highlighted = await highlightCodeLines(text, detectLanguage(filePath), {
    startLine: query.startLine,
    endLine: query.endLine,
  });

  return {
    kind: "code",
    path: filePath,
    displayPath: displayPath,
    language: highlighted.language,
    totalLines: highlighted.totalLines,
    startLine: highlighted.startLine,
    endLine: highlighted.endLine,
    lines: highlighted.lines,
    raw: highlighted.sliceText,
  };
}

/**
 * The view of a file artifact's stored copy, under its file name: a text view, or `binary` with
 * `rawUrl` (the artifact's data URL) for binary or oversized data.
 */
export function loadArtifactFileView(
  fileName: string,
  data: Uint8Array,
  rawUrl: string,
  query: Omit<FileViewQuery, "path">,
): Promise<FileViewResponse> {
  const buf = toBuffer(data);
  if (buf.length > MAX_TEXT_READ_BYTES || isProbablyBinary(buf)) {
    return Promise.resolve({
      kind: "binary",
      path: fileName,
      displayPath: fileName,
      mimeType: "application/octet-stream",
      size: buf.length,
      rawUrl,
    });
  }
  // A generic file artifact downloads from `rawUrl`, so HTML shows as source here.
  return textFileView(fileName, fileName, buf.toString("utf8"), undefined, query);
}

interface RawFilePayload {
  resolvedPath: string;
  fileName: string;
  mimeType: string;
  inlineAllowed: boolean;
  data: Buffer;
}

/** A session file's bytes for the raw route; with `rev`, as they are at that git commit. */
export async function loadSessionRawFile(
  provider: SessionFileProvider,
  rawPath: string,
  rev?: string,
): Promise<RawFilePayload> {
  const readRes = rev
    ? await provider.readAt(rawPath, rev, MAX_HOST_FILE_BYTES)
    : await provider.read(rawPath, MAX_HOST_FILE_BYTES);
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
