/** Unit tests for HTTP-level Bearer auth and session header checks on `/ws/agent` and `/ws/host`. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../../../../src/server/base/config.ts";
import { Server } from "../../../../src/server/http/server.ts";

/** The login cookie for token `secret-token` on the server's default port 5173. */
const LOGIN_COOKIE = `botdepot-session-5173=${createHmac("sha256", "secret-token").update("botdepot browser session").digest("base64url")}`;

function makeUpgradeMocks(url: string, headers: Record<string, string> = {}) {
  const chunks: string[] = [];
  let destroyed = false;
  const req = { url, headers } as unknown as IncomingMessage;
  const socket = {
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    destroy() {
      destroyed = true;
    },
    // `ws` refuses a malformed handshake with `end`.
    end(chunk?: string) {
      if (chunk) chunks.push(chunk);
    },
    on() {},
    once() {},
    removeListener() {},
  } as unknown as Duplex;
  return {
    req,
    socket,
    get response() {
      return chunks.join("");
    },
    get destroyed() {
      return destroyed;
    },
  };
}

describe("Server.handleUpgrade auth", () => {
  let prevStateDir: string | undefined;
  let tempStateDir = "";

  let prevConfigDir: string | undefined;

  before(() => {
    prevStateDir = process.env.BOTDEPOT_STATE_DIR;
    prevConfigDir = process.env.BOTDEPOT_CONFIG_DIR;
    tempStateDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-ws-test-"));
    process.env.BOTDEPOT_STATE_DIR = tempStateDir;
    // The user's own config.yaml must not reach /api/settings here.
    process.env.BOTDEPOT_CONFIG_DIR = path.join(tempStateDir, "config");
  });

  after(() => {
    if (prevStateDir === undefined) {
      delete process.env.BOTDEPOT_STATE_DIR;
    } else {
      process.env.BOTDEPOT_STATE_DIR = prevStateDir;
    }
    if (prevConfigDir === undefined) {
      delete process.env.BOTDEPOT_CONFIG_DIR;
    } else {
      process.env.BOTDEPOT_CONFIG_DIR = prevConfigDir;
    }
    if (tempStateDir) rmSync(tempStateDir, { recursive: true, force: true });
  });

  it("rejects /ws/agent with 401 when Authorization Bearer token is missing or wrong", () => {
    const server = new Server("secret-token");
    try {
      const missing = makeUpgradeMocks("/ws/agent");
      assert.equal(server.handleUpgrade(missing.req, missing.socket, Buffer.alloc(0)), true);
      assert.match(missing.response, /^HTTP\/1\.1 401 Unauthorized/);
      assert.equal(missing.destroyed, true);

      const wrong = makeUpgradeMocks("/ws/agent", { authorization: "Bearer wrong" });
      assert.equal(server.handleUpgrade(wrong.req, wrong.socket, Buffer.alloc(0)), true);
      assert.match(wrong.response, /^HTTP\/1\.1 401 Unauthorized/);
      assert.equal(wrong.destroyed, true);
    } finally {
      server.close();
    }
  });

  it("validates Bearer token and X-Botdepot-Session on /ws/host before upgrading", () => {
    const server = new Server("secret-token");
    try {
      const noAuth = makeUpgradeMocks("/ws/host", { "x-botdepot-session": "s1" });
      assert.equal(server.handleUpgrade(noAuth.req, noAuth.socket, Buffer.alloc(0)), true);
      assert.match(noAuth.response, /^HTTP\/1\.1 401 Unauthorized/);

      const noSession = makeUpgradeMocks("/ws/host", { authorization: "Bearer secret-token" });
      assert.equal(server.handleUpgrade(noSession.req, noSession.socket, Buffer.alloc(0)), true);
      assert.match(noSession.response, /^HTTP\/1\.1 400 Bad Request/);

      const unknownSession = makeUpgradeMocks("/ws/host", {
        authorization: "Bearer secret-token",
        "x-botdepot-session": "does-not-exist",
      });
      assert.equal(
        server.handleUpgrade(unknownSession.req, unknownSession.socket, Buffer.alloc(0)),
        true,
      );
      assert.match(unknownSession.response, /^HTTP\/1\.1 404 Not Found/);
    } finally {
      server.close();
    }
  });

  it("enforces Host/Origin rules based on listenHost and allows Bearer-authenticated API calls", async () => {
    const server = new Server("secret-token");
    try {
      const makeRes = () => {
        let statusCode = 200;
        let body = "";
        const res = {
          get statusCode() {
            return statusCode;
          },
          set statusCode(v: number) {
            statusCode = v;
          },
          setHeader() {},
          end(chunk?: string) {
            if (chunk) body += chunk;
          },
        } as unknown as ServerResponse;
        return {
          res,
          get statusCode() {
            return statusCode;
          },
          get body() {
            return body;
          },
        };
      };

      // Default loopback listenHost rejects unauthenticated non-local Host.
      const unauthRemote = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: { host: "192.168.1.10:5173", "x-botdepot-ui": "1", cookie: LOGIN_COOKIE },
        } as unknown as IncomingMessage,
        unauthRemote.res,
      );
      assert.equal(unauthRemote.statusCode, 403);

      // Valid Bearer token succeeds on /api/tools even with a remote Host header.
      const authRemote = makeRes();
      await server.handleApi(
        {
          url: "/api/tools",
          method: "GET",
          headers: { host: "192.168.1.10:5173", authorization: "Bearer secret-token" },
        } as IncomingMessage,
        authRemote.res,
      );
      assert.equal(authRemote.statusCode, 200);

      // A bearer client skips the browser checks on every route: they guard the login cookie.
      const bearerSettings = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: { host: "192.168.1.10:5173", authorization: "Bearer secret-token" },
        } as unknown as IncomingMessage,
        bearerSettings.res,
      );
      assert.equal(bearerSettings.statusCode, 200);
      const bearerUi = makeUpgradeMocks("/ws/ui", {
        host: "192.168.1.10:5173",
        origin: "https://evil.example",
        authorization: "Bearer secret-token",
      });
      server.handleUpgrade(bearerUi.req, bearerUi.socket, Buffer.alloc(0));
      // Past the checks, `ws` refuses the mock's incomplete handshake with its own error.
      assert.doesNotMatch(bearerUi.response, /^HTTP\/1\.1 40[13] /);
      assert.match(bearerUi.response, /^HTTP\/1\.1 4/);

      // A loopback listener refuses a page served on another local port, even without
      // `Sec-Fetch-Site`, and accepts its own origin.
      const otherPort = makeUpgradeMocks("/ws/ui", {
        host: "127.0.0.1:5173",
        origin: "http://localhost:3000",
        cookie: LOGIN_COOKIE,
      });
      server.handleUpgrade(otherPort.req, otherPort.socket, Buffer.alloc(0));
      assert.match(otherPort.response, /^HTTP\/1\.1 403 Forbidden/);
      const ownOrigin = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: {
            host: "127.0.0.1:5173",
            origin: "http://127.0.0.1:5173",
            "x-botdepot-ui": "1",
            cookie: LOGIN_COOKIE,
          },
        } as unknown as IncomingMessage,
        ownOrigin.res,
      );
      assert.equal(ownOrigin.statusCode, 200);

      // A non-loopback listener allows same-origin UI requests, while still rejecting
      // cross-origin requests.
      server.setListenHost("192.168.1.10");
      const sameOrigin = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: {
            host: "192.168.1.10:5173",
            origin: "https://192.168.1.10:5173",
            "x-botdepot-ui": "1",
            cookie: LOGIN_COOKIE,
          },
        } as unknown as IncomingMessage,
        sameOrigin.res,
      );
      assert.equal(sameOrigin.statusCode, 200);

      // Over HTTP/2 (Vite's dev server with HTTPS) the host comes as `:authority`, not `Host`.
      const http2 = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: {
            ":authority": "192.168.1.10:5173",
            origin: "https://192.168.1.10:5173",
            "x-botdepot-ui": "1",
            cookie: LOGIN_COOKIE,
          },
        } as unknown as IncomingMessage,
        http2.res,
      );
      assert.equal(http2.statusCode, 200);

      // A network listener answers any name the host is reached by.
      const byName = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: {
            host: "mymac.local:5173",
            origin: "https://mymac.local:5173",
            "x-botdepot-ui": "1",
            cookie: LOGIN_COOKIE,
          },
        } as unknown as IncomingMessage,
        byName.res,
      );
      assert.equal(byName.statusCode, 200);

      const crossOrigin = makeRes();
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: {
            host: "192.168.1.10:5173",
            origin: "https://evil.example:5173",
            "x-botdepot-ui": "1",
            cookie: LOGIN_COOKIE,
          },
        } as unknown as IncomingMessage,
        crossOrigin.res,
      );
      assert.equal(crossOrigin.statusCode, 403);

      // Wildcard listenHost allows matching Origin on /ws/ui, but blocks mismatched Origin.
      server.setListenHost("0.0.0.0");
      const badUiUpgrade = makeUpgradeMocks("/ws/ui", {
        host: "10.0.0.5:5173",
        origin: "https://evil.example",
        cookie: LOGIN_COOKIE,
      });
      assert.equal(
        server.handleUpgrade(badUiUpgrade.req, badUiUpgrade.socket, Buffer.alloc(0)),
        true,
      );
      assert.match(badUiUpgrade.response, /^HTTP\/1\.1 403 Forbidden/);

      // Settings and directory listing answer browsers on any address; listing needs
      // launch.enabled, which applies to every browser alike.
      const uiRequest = (url: string) =>
        ({
          url,
          method: "GET",
          headers: { host: "10.0.0.5:5173", "x-botdepot-ui": "1", cookie: LOGIN_COOKIE },
          socket: { remoteAddress: "10.0.0.9" },
        }) as unknown as IncomingMessage;
      const dirs = makeRes();
      await server.handleApi(uiRequest("/api/dirs?path=~"), dirs.res);
      assert.equal(dirs.statusCode, 200);
      const settings = makeRes();
      await server.handleApi(uiRequest("/api/settings"), settings.res);
      assert.equal(settings.statusCode, 200);

      const noLaunch = new Server("secret-token", loadConfig({ launch: { enabled: false } }));
      try {
        noLaunch.setListenHost("0.0.0.0");
        const blocked = makeRes();
        await noLaunch.handleApi(uiRequest("/api/dirs?path=~"), blocked.res);
        assert.equal(blocked.statusCode, 403);
        const bearerBlocked = makeRes();
        await noLaunch.handleApi(
          {
            url: "/api/dirs?path=~",
            method: "GET",
            headers: { host: "10.0.0.5:5173", authorization: "Bearer secret-token" },
          } as unknown as IncomingMessage,
          bearerBlocked.res,
        );
        assert.equal(bearerBlocked.statusCode, 403);
      } finally {
        noLaunch.close();
      }
    } finally {
      server.close();
    }
  });
  it("logs a browser in with the token link and requires the cookie on UI routes", async () => {
    const server = new Server("secret-token");
    try {
      const respond = (url: string, headers: Record<string, string>) => {
        const sent: Record<string, string> = {};
        const res = {
          statusCode: 200,
          setHeader(name: string, value: string) {
            sent[name.toLowerCase()] = value;
          },
          end() {},
        } as unknown as ServerResponse;
        const handled = server.handlePage(
          { url, method: "GET", headers: { host: "127.0.0.1:5173", ...headers } } as never,
          res,
        );
        return { handled, status: res.statusCode, headers: sent };
      };
      const page = { "sec-fetch-dest": "document" };

      const link = respond("/s/abc?token=secret-token&x=1", page);
      assert.equal(link.status, 303);
      assert.equal(link.headers.location, "/s/abc?x=1");
      assert.equal(link.headers["set-cookie"]?.split(";")[0], LOGIN_COOKIE);
      assert.match(link.headers["set-cookie"] ?? "", /HttpOnly; SameSite=Lax/);

      // A path that parses to `//host/` still redirects within this server.
      assert.equal(
        respond("/.//evil.example/?token=secret-token", page).headers.location,
        "/evil.example/",
      );
      assert.equal(respond("/?token=wrong", page).status, 401);
      assert.equal(respond("/", page).status, 401);
      assert.equal(respond("/", { ...page, cookie: "botdepot-session-5173=forged" }).status, 401);
      assert.equal(respond("/", { ...page, cookie: LOGIN_COOKIE }).handled, false);
      // Every request needs the login, whatever its headers say it is for.
      const script = { "sec-fetch-dest": "script" };
      assert.equal(respond("/", {}).status, 401);
      assert.equal(respond("/?token=wrong", {}).status, 401);
      assert.equal(respond("/assets/app.js", script).status, 401);
      assert.equal(respond("/assets/app.js", { ...script, cookie: LOGIN_COOKIE }).handled, false);
      assert.equal(respond("/", { authorization: "Bearer secret-token" }).handled, false);
      // A rebound name never reaches the login.
      assert.equal(
        respond("/?token=secret-token", { ...page, host: "evil.example:5173" }).status,
        403,
      );

      const noCookie = makeUpgradeMocks("/ws/ui", {
        host: "127.0.0.1:5173",
        origin: "http://127.0.0.1:5173",
      });
      server.handleUpgrade(noCookie.req, noCookie.socket, Buffer.alloc(0));
      assert.match(noCookie.response, /^HTTP\/1\.1 401 Unauthorized/);

      let status = 0;
      await server.handleApi(
        {
          url: "/api/settings",
          method: "GET",
          headers: { host: "127.0.0.1:5173", "x-botdepot-ui": "1" },
        } as unknown as IncomingMessage,
        {
          set statusCode(v: number) {
            status = v;
          },
          setHeader() {},
          end() {},
        } as unknown as ServerResponse,
      );
      assert.equal(status, 401);
    } finally {
      server.close();
    }
  });
});
