/** Answering HTTP requests: JSON, files with the headers that keep them inert, and file errors. */
import type { ServerResponse } from "node:http";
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
/** The CDNs an HTML file in the file viewer, or an animation, may load scripts, styles, and fonts from. */
const HTML_FILE_CDNS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
];
const HTML_FILE_CDN_SOURCES = HTML_FILE_CDNS.join(" ");
/**
 * For a workspace HTML file in the file viewer: scripts run in an opaque origin, and only libraries
 * from `HTML_FILE_CDNS` load from the network. Fetches and remote images stay blocked, so a page a
 * prompt-injected agent wrote cannot easily send data out. `HTML_FILE_CONNECTIONS` closes what CSP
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
const HTML_ARTIFACT_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:";
/** For URLs that name a revision, so their content never changes. */
export const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";

/**
 * Headers for a file artifact's stored copy. Images, media, and PDFs display inline under a CSP
 * that runs nothing. An HTML page opens in its own tab with its scripts and CDN resources, but
 * sandboxed without `allow-same-origin`: its opaque origin sends `Origin: null`, which the UI
 * routes and `/ws/ui` refuse. Anything else downloads. The URL names the revision, so the copy is
 * cached as immutable.
 */
export function artifactDataHeaders(
  kind: ArtifactKind,
  file: ArtifactFile,
): Record<string, string> {
  return fileHeaders({
    contentType: file.mimeType,
    cache: IMMUTABLE_CACHE,
    csp: kind === "html" ? HTML_ARTIFACT_CSP : MEDIA_ARTIFACT_CSP,
    disposition: kind === "file" ? "attachment" : "inline",
    fileName: file.name,
  });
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
      csp: html ? HTML_FILE_CSP : MEDIA_ARTIFACT_CSP,
      ...(raw.inlineAllowed ? {} : { disposition: "attachment", fileName: raw.fileName }),
    }),
    // CSP does not cover DNS prefetching, which could carry data in a host name.
    ...(html
      ? { "connection-allowlist": HTML_FILE_CONNECTIONS, "x-dns-prefetch-control": "off" }
      : {}),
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

export function sendFile(res: ServerResponse, headers: Record<string, string>, data: Buffer): void {
  res.statusCode = 200;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(data);
}
