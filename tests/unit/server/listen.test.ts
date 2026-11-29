/** Unit tests for listen address parsing, URL formatting, and `botdepot serve` CLI args. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatHostPort,
  formatListenUrl,
  isLoopbackHost,
  isWildcardHost,
  parseListenAddress,
} from "../../../src/server/listen.ts";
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
  it("defaults to port 5173 with no network listener and parses --port, --listen, --rotate-credentials, and --config-dir", () => {
    assert.deepEqual(parseServeArgs([]), {
      port: 5173,
      listen: undefined,
      configDir: undefined,
      rotateCredentials: false,
    });
    assert.deepEqual(
      parseServeArgs([
        "--port",
        "8080",
        "--listen",
        "0.0.0.0:8443",
        "--config-dir",
        "/tmp/cfg",
        "--rotate-credentials",
      ]),
      {
        port: 8080,
        listen: { host: "0.0.0.0", port: 8443 },
        configDir: "/tmp/cfg",
        rotateCredentials: true,
      },
    );
    assert.deepEqual(parseServeArgs(["--listen=192.168.1.10"]), {
      port: 5173,
      listen: { host: "192.168.1.10" },
      configDir: undefined,
      rotateCredentials: false,
    });
  });

  it("rejects missing values and unknown options", () => {
    assert.throws(() => parseServeArgs(["--listen"]), /Missing value for --listen/);
    assert.throws(() => parseServeArgs(["--port"]), /Missing value for --port/);
    assert.throws(() => parseServeArgs(["--bogus"]), /Unknown option/);
  });
});
