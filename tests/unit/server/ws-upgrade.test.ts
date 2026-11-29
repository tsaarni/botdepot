/** Unit tests for HTTP-level Bearer auth and session header checks on `/ws/agent` and `/ws/host`. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { after, before, describe, it } from "node:test";
import { Server } from "../../../src/server/server.ts";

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

  before(() => {
    prevStateDir = process.env.BOTDEPOT_STATE_DIR;
    tempStateDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-ws-test-"));
    process.env.BOTDEPOT_STATE_DIR = tempStateDir;
  });

  after(() => {
    if (prevStateDir === undefined) {
      delete process.env.BOTDEPOT_STATE_DIR;
    } else {
      process.env.BOTDEPOT_STATE_DIR = prevStateDir;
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
          url: "/api/guides",
          method: "GET",
          headers: { host: "192.168.1.10:5173" },
        } as IncomingMessage,
        unauthRemote.res,
      );
      assert.equal(unauthRemote.statusCode, 403);

      // Valid Bearer token succeeds even with a remote Host header.
      const authRemote = makeRes();
      await server.handleApi(
        {
          url: "/api/guides",
          method: "GET",
          headers: { host: "192.168.1.10:5173", authorization: "Bearer secret-token" },
        } as IncomingMessage,
        authRemote.res,
      );
      assert.equal(authRemote.statusCode, 200);

      // Binding to a specific non-loopback host allows same-origin UI requests on that host,
      // while still rejecting cross-origin requests.
      server.setListenHost("192.168.1.10");
      const sameOrigin = makeRes();
      await server.handleApi(
        {
          url: "/api/guides",
          method: "GET",
          headers: {
            host: "192.168.1.10:5173",
            origin: "https://192.168.1.10:5173",
          },
        } as IncomingMessage,
        sameOrigin.res,
      );
      assert.equal(sameOrigin.statusCode, 200);

      const crossOrigin = makeRes();
      await server.handleApi(
        {
          url: "/api/guides",
          method: "GET",
          headers: {
            host: "192.168.1.10:5173",
            origin: "https://evil.example:5173",
          },
        } as IncomingMessage,
        crossOrigin.res,
      );
      assert.equal(crossOrigin.statusCode, 403);

      // Wildcard listenHost allows matching Origin on /ws/ui, but blocks mismatched Origin.
      server.setListenHost("0.0.0.0");
      const badUiUpgrade = makeUpgradeMocks("/ws/ui", {
        host: "10.0.0.5:5173",
        origin: "https://evil.example",
      });
      assert.equal(
        server.handleUpgrade(badUiUpgrade.req, badUiUpgrade.socket, Buffer.alloc(0)),
        true,
      );
      assert.match(badUiUpgrade.response, /^HTTP\/1\.1 403 Forbidden/);

      // HTTP-only listener (`allowAgents: false`) rejects /ws/agent and POST /api/mcp.
      const httpCtx = {
        allowAgents: false,
        allowUi: true,
        allowLaunch: false,
        listenHost: "127.0.0.1",
      };
      const httpAgentUpgrade = makeUpgradeMocks("/ws/agent", {
        authorization: "Bearer secret-token",
      });
      assert.equal(
        server.handleUpgrade(
          httpAgentUpgrade.req,
          httpAgentUpgrade.socket,
          Buffer.alloc(0),
          httpCtx,
        ),
        true,
      );
      assert.match(httpAgentUpgrade.response, /^HTTP\/1\.1 403 Forbidden/);

      const httpMcp = makeRes();
      await server.handleApi(
        {
          url: "/api/mcp",
          method: "POST",
          headers: { host: "127.0.0.1:5173", authorization: "Bearer secret-token" },
        } as IncomingMessage,
        httpMcp.res,
        httpCtx,
      );
      assert.equal(httpMcp.statusCode, 403);

      // Agent-only HTTPS listener (`allowUi: false`) rejects /ws/ui.
      const agentOnlyCtx = {
        allowAgents: true,
        allowUi: false,
        allowLaunch: false,
        listenHost: "0.0.0.0",
      };
      const agentOnlyUi = makeUpgradeMocks("/ws/ui", {
        host: "127.0.0.1:5174",
        origin: "https://127.0.0.1:5174",
      });
      assert.equal(
        server.handleUpgrade(agentOnlyUi.req, agentOnlyUi.socket, Buffer.alloc(0), agentOnlyCtx),
        true,
      );
      assert.match(agentOnlyUi.response, /^HTTP\/1\.1 403 Forbidden/);
    } finally {
      server.close();
    }
  });
});
