/** Answering HTTP requests: JSON, files with the headers that keep them inert, and file errors. */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ArtifactFile, ArtifactKind } from "../../protocol/ws-ui.ts";
import { HostFsError } from "../../shared/host-fs.ts";
import type { RawFilePayload } from "../documents/files.ts";

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

export function sendFsError(res: ServerResponse, err: unknown): void {
  if (err instanceof HostFsError) {
    const status =
      err.code === "ENOENT" ||
      err.code === "REV_NOT_FOUND" ||
      err.code === "NOT_IN_REPO" ||
      err.code === "MERGE_BASE_NOT_FOUND"
        ? 404
        : err.code === "BAD_REVISION"
          ? 400
          : err.code === "EACCES" || err.code === "EPERM"
            ? 403
            : err.code === "FILE_TOO_LARGE"
              ? 413
              : err.code === "HOST_DISCONNECTED" || err.code === "HOST_TIMEOUT"
                ? 503
                : 500;
    sendJson(res, status, {
      error: err.message,
      code: err.code,
      ...(err.size !== undefined ? { size: err.size } : {}),
    });
    return;
  }
  sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
}

const MEDIA_ARTIFACT_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/**
 * For audio and video opened in their own tab. The browser's player page loads the file again from
 * its own URL, which `sandbox` would block as another origin. The type is never sniffed as HTML.
 */
const PLAYER_CSP = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'";
/** The CDNs an HTML page may load scripts, styles, and fonts from. */
const HTML_FILE_CDNS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
];
const HTML_FILE_CDN_SOURCES = HTML_FILE_CDNS.join(" ");
/**
 * For an HTML page, a workspace file or a submitted one: scripts run in an opaque origin, and only
 * libraries from `HTML_FILE_CDNS` load from the network. Fetches and remote images stay blocked, so
 * a page a prompt-injected agent wrote cannot easily send data out. `HTML_FILE_CONNECTIONS` closes what CSP
 * leaves open.
 */
const HTML_FILE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  `script-src 'unsafe-inline' ${HTML_FILE_CDN_SOURCES}`,
  `style-src 'unsafe-inline' ${HTML_FILE_CDN_SOURCES}`,
  `font-src data: ${HTML_FILE_CDN_SOURCES}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");
/**
 * The `Connection-Allowlist` of the same page. It also blocks WebRTC, and navigation to any other
 * host, which CSP does not. Chromium applies it from version 152; other browsers ignore it.
 * Redirects are allowed for CDN URLs such as `lucide@latest`; CSP still checks where they lead.
 */
const HTML_FILE_CONNECTIONS = `(${HTML_FILE_CDNS.map((cdn) => `"${cdn}"`).join(" ")});redirects=allow`;
/** What an HTML page gets besides `HTML_FILE_CSP`. */
const HTML_FILE_HEADERS = {
  "connection-allowlist": HTML_FILE_CONNECTIONS,
  // CSP does not cover DNS prefetching, which could carry data in a host name.
  "x-dns-prefetch-control": "off",
};
/** The policy for a file that is not HTML, by its MIME type. */
function mediaCsp(mimeType: string): string {
  return /^(audio|video)\//.test(mimeType) ? PLAYER_CSP : MEDIA_ARTIFACT_CSP;
}

/** For URLs that name a revision, so their content never changes. */
export const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";

/**
 * Headers for a file artifact's stored copy. Images, media, and PDFs display inline under a CSP
 * that runs nothing. An HTML page runs its scripts under the policy of a workspace HTML file,
 * sandboxed without `allow-same-origin`: its opaque origin sends `Origin: null`, which the UI
 * routes and `/ws/ui` refuse. Anything else downloads. The URL names the revision, so the copy is
 * cached as immutable, except a page: the server fills in the page kit, which changes with BotDepot.
 */
export function artifactDataHeaders(
  kind: ArtifactKind,
  file: ArtifactFile,
): Record<string, string> {
  return {
    ...fileHeaders({
      contentType: file.mimeType,
      cache: kind === "html" ? "no-store" : IMMUTABLE_CACHE,
      csp: kind === "html" ? HTML_FILE_CSP : mediaCsp(file.mimeType),
      disposition: kind === "file" ? "attachment" : "inline",
      fileName: file.name,
    }),
    ...(kind === "html" ? HTML_FILE_HEADERS : {}),
  };
}

/**
 * Headers for a workspace file's bytes. HTML runs its scripts sandboxed, with libraries from a
 * few CDNs; other types run nothing, and those not `inlineAllowed` download.
 */
export function rawFileHeaders(
  raw: Pick<RawFilePayload, "mimeType" | "inlineAllowed" | "fileName">,
): Record<string, string> {
  const html = raw.mimeType === "text/html";
  return {
    ...fileHeaders({
      contentType: raw.mimeType,
      cache: "no-store",
      csp: html ? HTML_FILE_CSP : mediaCsp(raw.mimeType),
      ...(raw.inlineAllowed ? {} : { disposition: "attachment", fileName: raw.fileName }),
    }),
    ...(html ? HTML_FILE_HEADERS : {}),
  };
}

/**
 * Headers for a file response the browser must not sniff. With `disposition`, it names
 * `fileName` with quotes and line breaks replaced; `attachment` makes the browser save it.
 */
export function fileHeaders(opts: {
  contentType: string;
  cache: string;
  csp?: string;
  disposition?: "attachment" | "inline";
  fileName?: string;
}): Record<string, string> {
  const safeName = (opts.fileName ?? "").replace(/["\\\r\n]/g, "_");
  return {
    "content-type": opts.contentType,
    "x-content-type-options": "nosniff",
    "cache-control": opts.cache,
    ...(opts.csp ? { "content-security-policy": opts.csp } : {}),
    ...(opts.disposition
      ? { "content-disposition": `${opts.disposition}; filename="${safeName}"` }
      : {}),
  };
}

/**
 * The first and last byte a `Range` header asks for of `size` bytes, `"none"` when they lie outside
 * the file, or undefined to send all of it: no header, several ranges, or one that is malformed.
 */
function requestedRange(
  header: string | undefined,
  size: number,
): { first: number; last: number } | "none" | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return undefined;
  const [, from, to] = match;
  // `bytes=-n` asks for the last n bytes.
  const first = from ? Number(from) : Math.max(0, size - Number(to));
  const last = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (from && to && Number(to) < Number(from)) return undefined;
  return first < size ? { first, last } : "none";
}

/** Answers with the file, or with the part the request's `Range` asks for, so players can seek. */
export function sendFile(
  req: Pick<IncomingMessage, "headers">,
  res: ServerResponse,
  headers: Record<string, string>,
  data: Buffer,
): void {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader("accept-ranges", "bytes");
  // Files have no validator, so an `If-Range` can never match and gets the whole file.
  const range = req.headers["if-range"]
    ? undefined
    : requestedRange(req.headers.range, data.length);
  if (range === "none") {
    res.statusCode = 416;
    res.setHeader("content-range", `bytes */${data.length}`);
    res.end();
  } else if (range) {
    res.statusCode = 206;
    res.setHeader("content-range", `bytes ${range.first}-${range.last}/${data.length}`);
    res.end(data.subarray(range.first, range.last + 1));
  } else {
    res.statusCode = 200;
    res.end(data);
  }
}
