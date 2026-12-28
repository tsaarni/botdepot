/** Session file viewer and raw streaming service backed by `SessionFileProvider` + Shiki. */

import path from "node:path";
import type { ReadData } from "../../diagram-next/data.ts";
import {
  type FileDiff,
  type FileViewResponse,
  type HighlightedLine,
  sessionFileUrl,
} from "../../protocol/rest-api.ts";
import type { HostReadResult } from "../../protocol/ws-host.ts";
import type { ArtifactFile } from "../../protocol/ws-ui.ts";
import { HostFsError, MAX_HOST_FILE_BYTES } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { dataReader } from "./chart-data.ts";
import { delimitedToMarkdown } from "./delimited-table.ts";
import {
  detectLanguage,
  highlightCodeLines,
  highlightFileDiff,
  highlightPatch,
} from "./highlight.ts";
import { compileMarkdownFile } from "./markdown.ts";
import { parsePatchFiles } from "./patch-text.ts";

/** The largest file shown as text. Previews that load `rawUrl` go up to `MAX_HOST_FILE_BYTES`. */
const MAX_TEXT_READ_BYTES = 1024 * 1024;

export const IMAGE_MIME: Record<string, string> = {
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

export const MARKDOWN_EXTS = new Set([".md", ".mdx", ".markdown"]);
const TABLE_DELIMITERS: Record<string, string> = { ".csv": ",", ".tsv": "\t" };
const PATCH_EXTS = new Set([".diff", ".patch"]);
const HTML_EXTS = new Set([".html", ".htm"]);

/**
 * Allowlist of MIME types permitted to render inline. HTML is safe here only because the raw route's
 * CSP `sandbox` gives the page an opaque origin and its other directives limit network loads.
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

/**
 * Why a file of `size` bytes is too large to show, or undefined when it is not. Files that the
 * browser loads from `rawUrl` have a higher limit than text; an excerpt of a page is text.
 */
function tooLargeReason(filePath: string, size: number, isExcerpt: boolean): string | undefined {
  const ext = path.extname(filePath).toLowerCase();
  const isPreview = HTML_EXTS.has(ext)
    ? !isExcerpt
    : SAFE_INLINE_MIMES.has(detectMimeType(filePath));
  const limit = isPreview ? MAX_HOST_FILE_BYTES : MAX_TEXT_READ_BYTES;
  if (size <= limit) return undefined;
  return `Too large to ${isPreview ? "preview" : "view as text"} (limit ${limit / 1024 ** 2} MB)`;
}

function isExcerptQuery(query: Pick<FileViewQuery, "startLine" | "endLine">): boolean {
  return query.startLine !== undefined || query.endLine !== undefined;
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
  /** Show the file's changes: `A...B` from the merge base, `A..B`, or `A` to the file on disk. */
  diff?: string;
}

/**
 * The view of a session file on its host; with `query.rev`, of the file at that git commit (with
 * `revision` set); with `query.diff`, of its changes (with `diff` set). Throws the provider's
 * `HostFsError` when it cannot be read.
 */
export async function loadSessionFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery,
): Promise<FileViewResponse> {
  if (query.diff) return loadDiffFileView(sessionId, provider, { ...query, diff: query.diff });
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
  const reason = tooLargeReason(st.resolvedPath, st.size, isExcerptQuery(query));
  if (reason) return tooLargeView(file, reason);
  if (IMAGE_MIME[ext]) return { kind: "image", mimeType: IMAGE_MIME[ext], ...file };
  if (ext === ".pdf") return { kind: "pdf", mimeType: "application/pdf", ...file };
  if (MEDIA_MIME[ext]) return { kind: "media", mimeType: MEDIA_MIME[ext], ...file };
  // Too large for source, so there is nothing to read here.
  if (st.size > MAX_TEXT_READ_BYTES) {
    return { kind: "html", path: file.path, displayPath: file.displayPath, rawUrl };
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
    dataReader({ sessionId, files: { provider, dir: path.dirname(readRes.resolvedPath) } }),
  );
}

/** The card for a file that is too large to show; the raw route serves only smaller ones. */
function tooLargeView(
  { rawUrl, ...file }: { path: string; displayPath: string; size: number; rawUrl?: string },
  reason: string,
): FileViewResponse {
  return {
    kind: "binary",
    mimeType: detectMimeType(file.path),
    ...file,
    ...(file.size <= MAX_HOST_FILE_BYTES ? { rawUrl } : {}),
    reason,
  };
}

/** The two sides of a `?diff=` value; `null` when it is not one of the three forms. */
export function parseDiffSpec(
  spec: string,
): { base: string; head?: string; mergeBase: boolean } | null {
  const range = /^(.+?)(\.\.\.?)(.+)$/.exec(spec);
  if (!range) return spec ? { base: spec, mergeBase: false } : null;
  const [, base, dots, head] = range;
  if (base.endsWith(".") || head.startsWith(".")) return null;
  return { base, head, mergeBase: dots === "..." };
}

/** One side of a diff, or `null` when the file does not exist there. */
async function readSide(read: () => Promise<HostReadResult>): Promise<HostReadResult | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof HostFsError && err.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * The view of a file's changes between two commits, or from a commit to the file on disk: the
 * whole newer side as code, with added and removed lines marked. With `startLine`/`endLine` (the
 * newer side's numbers), only those lines and the removed lines between them.
 */
async function loadDiffFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery & { diff: string },
): Promise<FileViewResponse> {
  const spec = parseDiffSpec(query.diff);
  if (!spec) throw new HostFsError("BAD_REVISION", `Not a diff: ${query.diff}`);
  const head = spec.head;
  const [base, headRevision] = await Promise.all([
    provider.revision(query.path, spec.base, spec.mergeBase ? head : undefined),
    head ? provider.revision(query.path, head) : Promise.resolve(undefined),
  ]);
  const [older, newer] = await Promise.all([
    readSide(() => provider.readAt(query.path, base.commit, MAX_HOST_FILE_BYTES)),
    readSide(() =>
      headRevision
        ? provider.readAt(query.path, headRevision.commit, MAX_HOST_FILE_BYTES)
        : provider.read(query.path, MAX_HOST_FILE_BYTES),
    ),
  ]);
  const shown = newer ?? older;
  if (!shown) {
    throw new HostFsError("ENOENT", `${query.path} exists on neither side of ${query.diff}`);
  }
  const oldBuf = older && toBuffer(older.data);
  const newBuf = newer && toBuffer(newer.data);
  const diffOf = (counts: { additions: number; deletions: number }): FileDiff => ({
    spec: query.diff,
    base,
    ...(headRevision ? { head: headRevision } : {}),
    mergeBase: spec.mergeBase,
    // Bytes decide, since a binary file has no line counts.
    status: !oldBuf
      ? "added"
      : !newBuf
        ? "deleted"
        : oldBuf.equals(newBuf)
          ? "unchanged"
          : "modified",
    ...counts,
  });
  // Large or binary files show as a card, as they do outside a diff.
  const asText = (buf: Buffer | null) =>
    !buf || (buf.length <= MAX_TEXT_READ_BYTES && !isProbablyBinary(buf));
  if (!asText(oldBuf) || !asText(newBuf)) {
    const rev = newer ? headRevision?.commit : base.commit;
    // Changes show as text whatever the file is, so the text limit holds.
    const reason = tooLargeReason("", Math.max(oldBuf?.length ?? 0, newBuf?.length ?? 0), true);
    return {
      kind: "binary",
      path: shown.resolvedPath,
      displayPath: shown.displayPath,
      mimeType: detectMimeType(shown.resolvedPath),
      size: shown.size,
      rawUrl: sessionFileUrl(sessionId, shown.resolvedPath, rev),
      ...(reason ? { reason } : {}),
      diff: diffOf({ additions: 0, deletions: 0 }),
    };
  }
  const { lines, language, additions, deletions } = await highlightFileDiff(
    shown.resolvedPath,
    oldBuf ? oldBuf.toString("utf8") : null,
    newBuf ? newBuf.toString("utf8") : null,
  );
  const numbered = lines.filter((line) => line.lineNumber > 0);
  const slice = sliceDiffLines(lines, query.startLine, query.endLine);
  return {
    kind: "code",
    path: shown.resolvedPath,
    displayPath: shown.displayPath,
    language,
    totalLines: numbered.length,
    startLine: slice.find((line) => line.lineNumber > 0)?.lineNumber ?? 1,
    endLine: slice.findLast((line) => line.lineNumber > 0)?.lineNumber ?? numbered.length,
    lines: slice,
    raw: slice
      .filter((line) => line.lineNumber > 0)
      .map((line) => line.tokens.map((tok) => tok.content).join(""))
      .join("\n"),
    diff: diffOf({ additions, deletions }),
  };
}

/**
 * The lines numbered `startLine`-`endLine` and the removed lines between them, with the removed
 * lines just before `startLine` that it replaced; all lines without a range.
 */
function sliceDiffLines(
  lines: HighlightedLine[],
  startLine: number | undefined,
  endLine: number | undefined,
): HighlightedLine[] {
  if (startLine === undefined && endLine === undefined) return lines;
  const from = startLine ?? 1;
  const to = endLine ?? Number.POSITIVE_INFINITY;
  let first = lines.findIndex((line) => line.lineNumber >= from);
  while (first > 0 && lines[first - 1].lineNumber === 0) first -= 1;
  const last = lines.findLastIndex((line) => line.lineNumber > 0 && line.lineNumber <= to);
  return first < 0 || last < first ? [] : lines.slice(first, last + 1);
}

/** The view of a file as it is at the commit `query.rev`. */
async function loadRevisionFileView(
  sessionId: string,
  provider: SessionFileProvider,
  query: FileViewQuery & { rev: string },
): Promise<FileViewResponse> {
  let res: HostReadResult;
  try {
    res = await provider.readAt(query.path, query.rev, MAX_HOST_FILE_BYTES);
  } catch (err) {
    if (!(err instanceof HostFsError) || err.code !== "FILE_TOO_LARGE" || !err.size) throw err;
    const reason = tooLargeReason(query.path, err.size, isExcerptQuery(query));
    if (!reason) throw err;
    const revision = await provider.revision(query.path, query.rev);
    const filePath = path.join(revision.repository, revision.repositoryPath);
    return {
      ...tooLargeView({ path: filePath, displayPath: query.path, size: err.size }, reason),
      revision,
    };
  }
  const revision = res.revision;
  const ext = path.extname(res.resolvedPath).toLowerCase();
  // Pin the raw bytes to the commit resolved here, since a branch may move before they load.
  const rawUrl = sessionFileUrl(sessionId, res.resolvedPath, revision?.commit ?? query.rev);
  const file = { path: res.resolvedPath, displayPath: res.displayPath, size: res.size, rawUrl };
  const at = revision ? { revision } : {};
  const reason = tooLargeReason(res.resolvedPath, res.size, isExcerptQuery(query));
  if (reason) return { ...tooLargeView(file, reason), ...at };
  if (IMAGE_MIME[ext]) return { kind: "image", mimeType: IMAGE_MIME[ext], ...file, ...at };
  if (ext === ".pdf") return { kind: "pdf", mimeType: "application/pdf", ...file, ...at };
  if (MEDIA_MIME[ext]) return { kind: "media", mimeType: MEDIA_MIME[ext], ...file, ...at };
  if (res.size > MAX_TEXT_READ_BYTES) {
    return { kind: "html", path: file.path, displayPath: file.displayPath, rawUrl, ...at };
  }
  const buf = toBuffer(res.data);
  if (isProbablyBinary(buf)) {
    return { kind: "binary", mimeType: detectMimeType(res.resolvedPath), ...file, ...at };
  }
  const view = await textFileView(
    res.resolvedPath,
    res.displayPath,
    buf.toString("utf8"),
    rawUrl,
    query,
    dataReader({ sessionId, files: { provider, dir: path.dirname(res.resolvedPath) } }),
  );
  return { ...view, ...at };
}

/**
 * The view of a text file, picked by extension for the whole file: Markdown (with components
 * in `.mdx`, whose charts read their data through `readData`), CSV/TSV as a table, a patch as
 * diffs, and HTML (when `rawUrl` can show it inline); else highlighted code.
 */
async function textFileView(
  filePath: string,
  displayPath: string,
  text: string,
  rawUrl: string | undefined,
  query: Omit<FileViewQuery, "path">,
  readData?: ReadData,
): Promise<FileViewResponse> {
  const ext = path.extname(filePath).toLowerCase();
  const isExcerpt = isExcerptQuery(query);
  const delimiter = TABLE_DELIMITERS[ext];

  if (!isExcerpt && PATCH_EXTS.has(ext)) {
    const [highlighted, files] = await Promise.all([
      highlightCodeLines(text, detectLanguage(filePath)),
      highlightPatch(parsePatchFiles(text)),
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
    const [highlighted, compiled] = await Promise.all([
      highlightCodeLines(text, detectLanguage(filePath)),
      delimiter
        ? compileMarkdownFile(delimitedToMarkdown(text, delimiter), "md")
        : compileMarkdownFile(text, ext === ".mdx" ? "mdx" : "md", readData),
    ]);
    return {
      kind: "markdown",
      path: filePath,
      displayPath: displayPath,
      totalLines: highlighted.totalLines,
      lines: highlighted.lines,
      compiledBlocks: compiled.blocks,
    };
  }

  if (!isExcerpt && rawUrl && HTML_EXTS.has(ext)) {
    const highlighted = await highlightCodeLines(text, detectLanguage(filePath));
    return {
      kind: "html",
      path: filePath,
      displayPath: displayPath,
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
 * The view of a file artifact's stored copy, under its file name: a player for audio and video, a
 * text view, a preview for an HTML page, or `binary` for other binary or oversized data. `rawUrl` is
 * the artifact's data URL. Charts in an `.mdx` artifact read their data through `readData`.
 */
export async function loadArtifactFileView(
  { name: fileName, mimeType }: Pick<ArtifactFile, "name" | "mimeType">,
  data: Uint8Array,
  rawUrl: string,
  query: Omit<FileViewQuery, "path">,
  readData?: ReadData,
): Promise<FileViewResponse> {
  if (/^(audio|video)\//.test(mimeType)) {
    return {
      kind: "media",
      path: fileName,
      displayPath: fileName,
      mimeType,
      size: data.length,
      rawUrl,
    };
  }
  const buf = toBuffer(data);
  // Before the text limit: a page with images inside is large, and still one to show.
  if (mimeType === "text/html") {
    const page = { kind: "html" as const, path: fileName, displayPath: fileName, rawUrl };
    if (buf.length > MAX_TEXT_READ_BYTES) return page;
    const { lines } = await highlightCodeLines(buf.toString("utf8"), "html");
    return { ...page, lines };
  }
  // A generic file artifact has no preview by `rawUrl`, so every kind has the text limit.
  const reason = tooLargeReason("", buf.length, true);
  if (reason || isProbablyBinary(buf)) {
    return {
      kind: "binary",
      path: fileName,
      displayPath: fileName,
      mimeType: "application/octet-stream",
      size: buf.length,
      rawUrl,
      ...(reason ? { reason } : {}),
    };
  }
  // A generic file artifact downloads from `rawUrl`, so HTML shows as source here.
  return textFileView(fileName, fileName, buf.toString("utf8"), undefined, query, readData);
}

export interface RawFilePayload {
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
