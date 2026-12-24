/** The `/api/*` route entry and who may call the server: the bearer token agents send, and the login and browser checks for everyone else. */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { BrowserLogin } from "./browser-login.ts";
import { isLoopbackHost, stripHostBrackets } from "./listen-address.ts";

/**
 * Who may call an API route. The bearer token opens every route; without it, `agent` routes are
 * closed, and a logged-in browser may call the others when the request comes from BotDepot's own
 * page: `ui` for the page's `fetch` calls, `raw` for files it embeds or links to.
 */
export type RouteAccess = "agent" | "ui" | "raw";

/** One entry of the `/api/*` table. */
export interface Route {
  method: "GET" | "POST" | "PUT";
  pattern: RegExp;
  access: RouteAccess;
  /** `params` are the pattern's groups, URI-decoded. */
  handle: (
    req: IncomingMessage,
    res: ServerResponse,
    params: string[],
    url: URL,
  ) => Promise<void> | void;
}

/** Why a request is refused, as an HTTP answer. */
export interface Refusal {
  status: 401 | 403;
  error: string;
}

export class RequestChecks {
  readonly login: BrowserLogin;
  private readonly token: string;
  private listenHost = "127.0.0.1";

  constructor(token: string) {
    this.token = token;
    this.login = new BrowserLogin(token);
  }

  setListenHost(host: string): void {
    this.listenHost = stripHostBrackets(host).toLowerCase();
  }

  hasBearer(req: IncomingMessage): boolean {
    const given = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${this.token}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /**
   * Why an API request is refused, or undefined when it may go on. `access` is undefined for an
   * unknown route, so only callers who are let in learn that it does not exist. A bearer client
   * sends the token itself, so it skips the browser checks, which guard the login cookie that a
   * browser sends on its own.
   */
  refusal(req: IncomingMessage, access: RouteAccess | undefined): Refusal | undefined {
    if (this.hasBearer(req)) return undefined;
    if (access === "agent") return { status: 401, error: "Unauthorized" };
    if (!this.allowsHost(req)) return { status: 403, error: "Forbidden host" };
    if (!this.login.isLoggedIn(req)) return { status: 401, error: "Not logged in" };
    const allowed =
      access === undefined ||
      (isAllowedOrigin(req) &&
        isAllowedSecFetchSite(req, access === "raw") &&
        (access === "raw" || req.headers["x-botdepot-ui"] === "1"));
    return allowed ? undefined : { status: 403, error: "Forbidden" };
  }

  /** Why a browser's WebSocket upgrade is refused; the bearer token skips the checks here too. */
  socketRefusal(req: IncomingMessage): Refusal | undefined {
    if (this.hasBearer(req)) return undefined;
    if (!this.allowsHost(req) || !isAllowedOrigin(req) || !isAllowedSecFetchSite(req, false)) {
      return { status: 403, error: "Forbidden" };
    }
    return this.login.isLoggedIn(req) ? undefined : { status: 401, error: "Unauthorized" };
  }

  /**
   * A loopback listener answers only loopback names, which blocks DNS rebinding. A network listener
   * answers any name the host is reached by, through any interface.
   */
  allowsHost(req: IncomingMessage): boolean {
    const host = requestHost(req);
    if (!host) return false;
    if (!isLoopbackHost(this.listenHost)) return true;
    try {
      const url = new URL(`https://${host}`);
      return isLoopbackHost(stripHostBrackets(url.hostname));
    } catch {
      return false;
    }
  }
}

/**
 * The host the request was sent to: `Host` over HTTP/1.1, or the `:authority` pseudo-header over
 * HTTP/2, which Vite's dev server speaks when it serves HTTPS.
 */
function requestHost(req: IncomingMessage): string | undefined {
  const host = req.headers.host ?? req.headers[":authority"];
  return typeof host === "string" ? host : undefined;
}

/**
 * A sent `Origin` must be this server: the scheme's host and port the request is addressed to,
 * which `allowsHost` checks. So a page served on another port of the same machine is
 * refused too, also in browsers that send no `Sec-Fetch-Site` on WebSocket upgrades.
 */
function isAllowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = requestHost(req);
  if (!host) return false;
  try {
    const url = new URL(origin);
    return url.host === new URL(`${url.protocol}//${host}`).host;
  } catch {
    return false;
  }
}

function isAllowedSecFetchSite(req: IncomingMessage, requireSameOrigin: boolean): boolean {
  const site = req.headers["sec-fetch-site"];
  if (!site) return !requireSameOrigin;
  if (site === "same-origin") return true;
  if (!requireSameOrigin && site === "none") return true;
  return false;
}
