/** Unit tests for listen address parsing, the one listener's setup, and `botdepot serve` CLI args. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../../../src/server/config.ts";
import {
  formatHostPort,
  formatListenUrl,
  isLoopbackHost,
  isWildcardHost,
  parseListenAddress,
} from "../../../src/server/listen.ts";
import { listenerConnectInfo, resolveListener } from "../../../src/server/listener.ts";
import { parseServeArgs } from "../../../src/server/serve.ts";

describe("parseListenAddress", () => {
  it("parses host-only and host:port IPv4/hostname values", () => {
    assert.deepEqual(parseListenAddress("127.0.0.1"), { host: "127.0.0.1" });
    assert.deepEqual(parseListenAddress("0.0.0.0"), { host: "0.0.0.0" });
    assert.deepEqual(parseListenAddress("0.0.0.0:8080"), { host: "0.0.0.0", port: 8080 });
    assert.deepEqual(parseListenAddress("192.168.1.10:5173"), {
      host: "192.168.1.10",
      port: 5173,
    });
    assert.deepEqual(parseListenAddress("localhost:9000"), { host: "localhost", port: 9000 });
  });

  it("parses bare and bracketed IPv6 addresses", () => {
    assert.deepEqual(parseListenAddress("::1"), { host: "::1" });
    assert.deepEqual(parseListenAddress("::"), { host: "::" });
    assert.deepEqual(parseListenAddress("[::1]"), { host: "::1" });
    assert.deepEqual(parseListenAddress("[::]:8080"), { host: "::", port: 8080 });
  });

  it("rejects empty hosts and out-of-range ports", () => {
    assert.throws(() => parseListenAddress(""), /Invalid listen address/);
    assert.throws(() => parseListenAddress(":8080"), /Missing host/);
    assert.throws(() => parseListenAddress("0.0.0.0:"), /Missing port/);
    assert.throws(() => parseListenAddress("0.0.0.0:70000"), /Invalid port/);
    assert.throws(() => parseListenAddress("[::]:abc"), /Invalid IPv6/);
  });
});

describe("listen formatting and classification", () => {
  it("maps wildcard addresses to loopback HTTPS URLs and formats IPv6 brackets", () => {
    assert.equal(formatListenUrl("0.0.0.0", 5173), "https://127.0.0.1:5173");
    assert.equal(formatListenUrl("::", 5173), "https://[::1]:5173");
    assert.equal(formatListenUrl("192.168.1.10", 8080), "https://192.168.1.10:8080");
    assert.equal(formatListenUrl("::1", 8080), "https://[::1]:8080");
    assert.equal(formatHostPort("::", 5173), "[::]:5173");
  });

  it("classifies loopback and wildcard hosts", () => {
    assert.equal(isLoopbackHost("127.0.0.1"), true);
    assert.equal(isLoopbackHost("localhost"), true);
    assert.equal(isLoopbackHost("::1"), true);
    assert.equal(isLoopbackHost("[::1]"), true);
    assert.equal(isLoopbackHost("0.0.0.0"), false);
    assert.equal(isLoopbackHost("192.168.1.10"), false);

    assert.equal(isWildcardHost("0.0.0.0"), true);
    assert.equal(isWildcardHost("::"), true);
    assert.equal(isWildcardHost("127.0.0.1"), false);
  });
});

describe("parseServeArgs", () => {
  it("parses --listen, --rotate-credentials, and --config-dir", () => {
    assert.deepEqual(parseServeArgs([]), {
      listen: undefined,
      configDir: undefined,
      rotateCredentials: false,
    });
    assert.deepEqual(
      parseServeArgs([
        "--listen",
        "0.0.0.0:8443",
        "--config-dir",
        "/tmp/cfg",
        "--rotate-credentials",
      ]),
      {
        listen: { host: "0.0.0.0", port: 8443 },
        configDir: "/tmp/cfg",
        rotateCredentials: true,
      },
    );
    assert.deepEqual(parseServeArgs(["--listen=192.168.1.10"]), {
      listen: { host: "192.168.1.10" },
      configDir: undefined,
      rotateCredentials: false,
    });
  });

  it("rejects missing values and unknown options, including the removed --port", () => {
    assert.throws(() => parseServeArgs(["--listen"]), /Missing value for --listen/);
    assert.throws(() => parseServeArgs(["--port", "8080"]), /Unknown option/);
    assert.throws(() => parseServeArgs(["--bogus"]), /Unknown option/);
  });
});

describe("resolveListener", () => {
  const prevConfigDir = process.env.BOTDEPOT_CONFIG_DIR;
  const prevListen = process.env.BOTDEPOT_LISTEN;
  let dir = "";
  before(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-listener-"));
    process.env.BOTDEPOT_CONFIG_DIR = dir;
    delete process.env.BOTDEPOT_LISTEN;
  });
  after(() => {
    restoreEnv("BOTDEPOT_CONFIG_DIR", prevConfigDir);
    restoreEnv("BOTDEPOT_LISTEN", prevListen);
    rmSync(dir, { recursive: true, force: true });
  });

  it("defaults to plain HTTP on 127.0.0.1:5173", () => {
    const setup = resolveListener(loadConfig());
    assert.equal(setup.host, "127.0.0.1");
    assert.equal(setup.port, 5173);
    assert.equal(setup.tls, undefined);
    assert.match(setup.token, /^[A-Za-z0-9_-]{16,}$/);
  });

  it("serves HTTPS only when listen.insecure is false", () => {
    const tls = resolveListener(
      loadConfig({ listen: { address: "0.0.0.0:8443", insecure: false } }),
    );
    assert.equal(tls.port, 8443);
    assert.ok(tls.tls?.fingerprint);
    const info = listenerConnectInfo(tls, "192.168.1.10", 8443);
    assert.deepEqual(info.urls, ["https://192.168.1.10:8443"]);
    assert.equal(info.auth, `${tls.token}.${tls.tls?.fingerprint}`);
    assert.equal(info.insecure, false);

    const plain = resolveListener(loadConfig({ listen: { address: "0.0.0.0" } }));
    assert.equal(plain.tls, undefined);
    const plainInfo = listenerConnectInfo(plain, "192.168.1.10", 5173);
    assert.deepEqual(plainInfo.urls, ["http://192.168.1.10:5173"]);
    assert.equal(plainInfo.auth, plain.token);
    assert.equal(plainInfo.insecure, true);
    assert.equal(plainInfo.loopbackOnly, false);
  });

  it("takes --listen over BOTDEPOT_LISTEN over listen.address", () => {
    process.env.BOTDEPOT_LISTEN = "127.0.0.1:7000";
    const config = loadConfig({ listen: { address: "127.0.0.1:6000" } });
    assert.equal(resolveListener(config).port, 7000);
    assert.equal(
      resolveListener(config, { override: { host: "127.0.0.1", port: 8000 } }).port,
      8000,
    );
    delete process.env.BOTDEPOT_LISTEN;
    assert.equal(resolveListener(config).port, 6000);
  });
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
