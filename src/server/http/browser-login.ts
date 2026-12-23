/** `BrowserLogin`, the web UI login: a cookie derived from the auth token, set by the token link. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/** How long a browser stays logged in, in seconds: 400 days, the most Chrome keeps a cookie. */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/** The login page; `examples` are the login URLs without the token, as the startup log prints them. */
function loginPage(examples: readonly string[]): string {
  const links = examples.map((u) => `<code>${escapeHtml(u)}/?token=…</code>`).join(" or ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BotDepot</title>
<style>
body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 20vh auto; padding: 0 1rem; color: #333; }
@media (prefers-color-scheme: dark) { body { background: #1e1e1e; color: #ddd; } }
code { font-size: 0.95em; }
</style>
</head>
<body>
<h1>BotDepot</h1>
<p>Open the login link printed in the terminal where BotDepot started. It looks like ${links}.</p>
</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`,
  );
}

/**
 * Checks and sets the login cookie. The cookie holds an HMAC of the auth token, so it never
 * carries the token itself, and a new token logs every browser out. Browsers send cookies to
 * every port of a host, so the name carries the port to keep two servers on one host apart.
 */
export class BrowserLogin {
  private readonly token: string;
  private readonly expected: Buffer;
  private cookieName = "botdepot-session";
  private secure = false;
  private loginUrls: readonly string[] = [];

  constructor(token: string) {
    this.token = token;
    this.expected = Buffer.from(
      createHmac("sha256", token).update("botdepot browser session").digest("base64url"),
    );
  }

  /**
   * Sets the listener the cookie belongs to: its port names the cookie, HTTPS adds `Secure`.
   * `loginUrls`, without the token, are the examples the login page shows.
   */
  setListener(url: string, loginUrls: readonly string[]): void {
    const parsed = new URL(url);
    this.cookieName = `botdepot-session-${parsed.port || (parsed.protocol === "https:" ? 443 : 80)}`;
    this.secure = parsed.protocol === "https:";
    this.loginUrls = loginUrls;
  }

  /** True when `req` carries a valid login cookie. */
  isLoggedIn(req: IncomingMessage): boolean {
    return readCookies(req.headers.cookie, this.cookieName).some((given) => {
      const buf = Buffer.from(given);
      return buf.length === this.expected.length && timingSafeEqual(buf, this.expected);
    });
  }

  /**
   * Answers a page request that needs the login: a document GET with `?token=` logs in with a
   * valid token and redirects to the same URL without it; any other document request without the
   * cookie gets the login page. Returns false for everything else.
   */
  handlePage(req: IncomingMessage, res: ServerResponse): boolean {
    if (!isDocumentRequest(req)) return false;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const given = url.searchParams.get("token");
    const head = req.method?.toUpperCase() === "HEAD";
    if (given !== null && !head && this.isToken(given)) {
      url.searchParams.delete("token");
      res.statusCode = 303;
      // One leading slash: `/.//host/` parses to the path `//host/`, which a browser would
      // follow to another host.
      res.setHeader("location", `/${url.pathname.replace(/^\/+/, "")}${url.search}`);
      res.setHeader("set-cookie", this.cookie());
      res.setHeader("cache-control", "no-store");
      res.setHeader("referrer-policy", "no-referrer");
      res.end();
      return true;
    }
    if (given === null && this.isLoggedIn(req)) return false;
    sendLoginPage(res, head, this.loginUrls);
    return true;
  }

  private isToken(given: string): boolean {
    const a = Buffer.from(given);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private cookie(): string {
    return [
      `${this.cookieName}=${this.expected.toString()}`,
      "Path=/",
      `Max-Age=${COOKIE_MAX_AGE}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(this.secure ? ["Secure"] : []),
    ].join("; ");
  }
}

/**
 * A top-level page load: `Sec-Fetch-Dest: document`, or, from a client that sends no
 * `Sec-Fetch-Dest`, one that accepts HTML.
 */
function isDocumentRequest(req: IncomingMessage): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  const dest = req.headers["sec-fetch-dest"];
  if (dest !== undefined) return dest === "document";
  return (req.headers.accept ?? "").includes("text/html");
}

/** The values of every cookie named `name` in a `Cookie` header; empty when there is none. */
function readCookies(header: string | undefined, name: string): string[] {
  const values: string[] = [];
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) values.push(part.slice(eq + 1).trim());
  }
  return values;
}

/** Sends the login page with status 401; `head` sends the headers only. */
function sendLoginPage(res: ServerResponse, head: boolean, examples: readonly string[]): void {
  res.statusCode = 401;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  );
  res.end(head ? undefined : loginPage(examples));
}
