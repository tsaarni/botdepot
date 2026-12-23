/** Unit tests for self-signed TLS certs, persisted remote credentials, fingerprint pinning, and resumable transport. */
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { WebSocket } from "ws";
import {
  CliWebSocket,
  pinnedHttpsRequest,
  verifyCertFingerprint,
} from "../../../../src/cli/tls-client.ts";
import { generateToken } from "../../../../src/protocol/connect.ts";
import { ResumableAgentTransport } from "../../../../src/server/agent/resumable-ws.ts";
import { loadConfig } from "../../../../src/server/base/config.ts";
import {
  computeCertFingerprint,
  generateSelfSignedCert,
  loadOrCreateCertificate,
} from "../../../../src/server/http/tls.ts";

class FakeWs extends EventEmitter {
  readonly OPEN = 1;
  readonly CLOSED = 3;
  readyState = 1;
  sent: string[] = [];

  send(data: string) {
    this.sent.push(data);
  }
  ping() {}
  close(code = 1000) {
    this.readyState = 3;
    this.emit("close", code);
  }
  terminate() {
    this.readyState = 3;
    this.emit("close", 1006);
  }
}

describe("TLS cert generation and persisted credentials", () => {
  let tempDir = "";

  before(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-tls-test-"));
  });

  after(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it("generates a valid self-signed ECDSA P-384 X.509v3 certificate and verifies fingerprint", () => {
    const generated = generateSelfSignedCert("botdepot");
    const x509 = new X509Certificate(generated.certPem);
    assert.match(x509.subject, /CN=botdepot/);
    assert.equal(x509.publicKey.asymmetricKeyDetails?.namedCurve, "secp384r1");
    assert.ok(x509.verify(x509.publicKey));
    assert.equal(computeCertFingerprint(generated.certPem), generated.fingerprint);
    assert.equal(verifyCertFingerprint(x509.raw, generated.fingerprint), undefined);

    const mismatch = verifyCertFingerprint(x509.raw, "A".repeat(43));
    assert.ok(mismatch instanceof Error);
    assert.match(mismatch.message, /fingerprint mismatch/);
  });

  it("sends nothing over HTTPS or WebSocket to a server whose certificate does not match", async () => {
    const cert = generateSelfSignedCert();
    const received: string[] = [];
    const server = createServer({ key: cert.keyPem, cert: cert.certPem }, (req, res) => {
      received.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.end("ok");
    });
    server.on("upgrade", (req, socket) => {
      received.push(`upgrade ${req.url} ${req.headers.authorization}`);
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const target = (fingerprint: string) => ({
      host: "127.0.0.1",
      port,
      url: `https://127.0.0.1:${port}`,
      token: "SECRET",
      auth: `SECRET.${fingerprint}`,
      fingerprint,
      secure: true,
    });
    const request = (fingerprint: string) =>
      pinnedHttpsRequest(target(fingerprint), {
        method: "GET",
        pathname: "/api/x",
        headers: { authorization: "Bearer SECRET" },
      });
    try {
      const wrong = "A".repeat(43);
      await assert.rejects(request(wrong), /fingerprint mismatch/);
      const ws = new CliWebSocket(target(wrong), "/ws/agent", { authorization: "Bearer SECRET" });
      const wsError = await new Promise<Error>((resolve) => ws.onError(resolve));
      assert.match(wsError.message, /fingerprint mismatch/);
      assert.deepEqual(received, []);

      assert.equal((await request(cert.fingerprint)).text, "ok");
      assert.deepEqual(received, ["GET /api/x Bearer SECRET"]);
    } finally {
      server.close();
    }
  });

  it("keeps the certificate across reloads and generates a new one once tls/ is deleted", () => {
    const first = loadOrCreateCertificate({ configDir: tempDir });
    assert.equal(loadOrCreateCertificate({ configDir: tempDir }).fingerprint, first.fingerprint);
    rmSync(path.join(tempDir, "tls"), { recursive: true });
    assert.notEqual(loadOrCreateCertificate({ configDir: tempDir }).fingerprint, first.fingerprint);
  });

  it("loads user-provisioned listen.tls.{cert,key} and auth.token from config.yaml", () => {
    const customDir = mkdtempSync(path.join(os.tmpdir(), "botdepot-custom-tls-"));
    try {
      const custom = generateSelfSignedCert("custom.local");
      const certFile = path.join(customDir, "my-cert.pem");
      const keyFile = path.join(customDir, "my-key.pem");
      const staticToken = "z".repeat(43);
      writeFileSync(certFile, custom.certPem, { mode: 0o600 });
      writeFileSync(keyFile, custom.keyPem, { mode: 0o600 });
      writeFileSync(
        path.join(customDir, "config.yaml"),
        [
          "listen:",
          "  address: 0.0.0.0:6443",
          "  insecure: false",
          "  tls:",
          "    cert: my-cert.pem",
          "    key: my-key.pem",
          "auth:",
          `  token: ${staticToken}`,
          "",
        ].join("\n"),
      );

      const cfg = loadConfig({}, customDir);
      assert.equal(cfg.listen?.address, "0.0.0.0:6443");
      assert.equal(cfg.listen?.tls?.cert, certFile);
      assert.equal(cfg.listen?.tls?.key, keyFile);
      assert.equal(cfg.auth?.token, staticToken);

      const creds = loadOrCreateCertificate({ configDir: customDir, tls: cfg.listen?.tls });
      assert.equal(creds.fingerprint, custom.fingerprint);
      assert.equal(creds.certPem, custom.certPem);
    } finally {
      rmSync(customDir, { recursive: true, force: true });
    }
  });
  it("generates tokens of 43 letters and digits", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateToken()));
    assert.equal(tokens.size, 50);
    for (const token of tokens) assert.match(token, /^[A-Za-z0-9]{43}$/);
  });
});

describe("ResumableAgentTransport", () => {
  it("buffers frames across abnormal disconnects and replays unacked frames on resume", () => {
    const ws1 = new FakeWs();
    const received: string[] = [];
    let disconnected = 0;
    let resumed = 0;
    let closed = 0;

    const transport = new ResumableAgentTransport(ws1 as unknown as WebSocket, true, {
      onData: (t) => received.push(t),
      onDisconnected: () => {
        disconnected += 1;
      },
      onResumed: () => {
        resumed += 1;
      },
      onClosed: () => {
        closed += 1;
      },
    });

    // Send two frames; client acks #1 only.
    transport.send("msg-1");
    transport.send("msg-2");
    assert.equal(ws1.sent.length, 2);
    ws1.emit("message", JSON.stringify({ type: "ack", seq: 1 }));

    // Client sends #1 to server.
    ws1.emit("message", JSON.stringify({ type: "data", seq: 1, data: "from-agent-1" }));
    assert.deepEqual(received, ["from-agent-1"]);

    // Simulate laptop sleep / abnormal TCP drop (1006).
    ws1.terminate();
    assert.equal(disconnected, 1);
    assert.equal(closed, 0);

    // Server sends #3 while disconnected — buffered without throwing.
    transport.send("msg-3");

    // Client reconnects with lastReceivedSeq = 1 -> server replays #2 and #3.
    const ws2 = new FakeWs();
    const serverSeq = transport.resume(ws2 as unknown as WebSocket, 1);
    assert.equal(serverSeq, 1);
    assert.equal(resumed, 1);
    assert.deepEqual(
      ws2.sent.map((s) => JSON.parse(s)),
      [
        { type: "data", seq: 2, data: "msg-2" },
        { type: "data", seq: 3, data: "msg-3" },
      ],
    );

    // Duplicate client frame #1 is ignored; #2 is delivered.
    ws2.emit("message", JSON.stringify({ type: "data", seq: 1, data: "from-agent-1" }));
    ws2.emit("message", JSON.stringify({ type: "data", seq: 2, data: "from-agent-2" }));
    assert.deepEqual(received, ["from-agent-1", "from-agent-2"]);

    // Graceful close (1000) ends the transport.
    ws2.close(1000);
    assert.equal(closed, 1);
  });
});
