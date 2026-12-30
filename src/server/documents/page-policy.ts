/**
 * What an HTML page, a workspace file or a submitted one, may load and send. The server puts these
 * rules in the headers of a page, and an exported page holds them itself.
 */

/** The CDNs a page may load scripts, styles, and fonts from. */
export const PAGE_CDNS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
];
const CDN_SOURCES = PAGE_CDNS.join(" ");

/**
 * The part of the Content-Security-Policy that also works inside a file. Only libraries from
 * `PAGE_CDNS` load from the network. Fetches and remote images stay blocked, so a page a
 * prompt-injected agent wrote cannot easily send data out.
 */
export const PAGE_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${CDN_SOURCES}`,
  `style-src 'unsafe-inline' ${CDN_SOURCES}`,
  `font-src data: ${CDN_SOURCES}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** A byte order mark, comments, and the doctype: what may come before the first tag. */
const PROLOGUE = /^(?:\xef\xbb\xbf)?(?:\s|<!--[\s\S]*?-->)*(?:<!doctype[^>]*>)?/i;

/**
 * `page` with `PAGE_CSP` in a `<meta>` tag before everything it could load. It comes after the
 * doctype, without which the browser would lay the page out in quirks mode.
 */
export function withPagePolicy(page: Buffer): Buffer {
  // One character for each byte, which keeps every other byte in any encoding.
  const text = page.toString("latin1");
  const at = PROLOGUE.exec(text)?.[0].length ?? 0;
  const tag = `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`;
  return Buffer.concat([page.subarray(0, at), Buffer.from(tag), page.subarray(at)]);
}
