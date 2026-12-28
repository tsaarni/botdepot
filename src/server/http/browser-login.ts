/** `BrowserLogin`, the web UI login: a cookie derived from the auth token, set by the token link. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { logoSvg } from "../../shared/logo.ts";

/** How long a browser stays logged in, in seconds: 400 days, the most Chrome keeps a cookie. */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/**
 * The login page; `examples` are the login URLs without the token, as the startup log prints them.
 * Nothing else loads without login, so the page has its own copy of the theme's colors and sizes.
 */
function loginPage(examples: readonly string[]): string {
  const links = examples.map((url) => `<code>${escapeHtml(url)}/?token=…</code>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BotDepot</title>
<style>
:root { color-scheme: light dark; }
body {
  box-sizing: border-box; min-height: 100vh; margin: 0; padding: 24px;
  display: grid; align-content: center; justify-content: center;
  grid-template-columns: minmax(0, 420px);
  font: 15px/1.6 "Inter Variable", Inter, system-ui, sans-serif;
  background: light-dark(#ffffff, #0a0c11); color: light-dark(#11141b, #eef1f7);
}
svg { display: block; width: 220px; height: auto; margin-bottom: 32px; }
h1 { margin: 0 0 8px; font-size: 21px; font-weight: 600; line-height: 1.35; letter-spacing: -0.01em; }
p { margin: 0 0 16px; color: light-dark(#2b313d, #c2c9d6); }
code {
  display: block; margin-top: 8px; padding: 12px 16px; overflow-wrap: anywhere;
  font: 14px/1.5 "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
  background: light-dark(#f5f6f8, #10131a);
  border: 1px solid light-dark(#c9ced8, #2c3242); border-radius: 12px;
}
</style>
</head>
<body>
<main>
${logoSvg("currentColor")}<h1>Open the login link</h1>
<p>Copy it from the terminal where BotDepot started. It looks like ${examples.length > 1 ? "one of these" : "this"}:</p>
${links}
</main>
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
   * Answers a request for the page or its assets that is not logged in: a GET with a valid
   * `?token=` logs in and redirects to the same URL without it; one with a wrong token or without
   * the cookie gets the login page. Returns false when the request is logged in.
   */
  handlePage(req: IncomingMessage, res: ServerResponse): boolean {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const given = url.searchParams.get("token");
    const method = (req.method ?? "GET").toUpperCase();
    if (given !== null && method === "GET" && this.isToken(given)) {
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
    sendLoginPage(res, method === "HEAD", this.loginUrls);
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
