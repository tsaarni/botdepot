/** Unit tests for the Zod-validated AppConfig registry. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../../../src/server/config.ts";

describe("loadConfig", () => {
  it("defaults to localhost-only (no listen config) with orientation enabled", () => {
    const cfg = loadConfig();
    assert.equal(cfg.orientation.enabled, true);
    assert.equal(cfg.listen, undefined);
    assert.equal(cfg.auth, undefined);
  });

  it("allows configuring listen.address, listen.tls, auth.token, and orientation", () => {
    const token = "t".repeat(43);
    const cfg = loadConfig({
      orientation: { enabled: false },
      listen: { address: "0.0.0.0:5174", tls: {} },
      auth: { token },
    });
    assert.equal(cfg.orientation.enabled, false);
    assert.equal(cfg.listen?.address, "0.0.0.0:5174");
    assert.deepEqual(cfg.listen?.tls, {});
    assert.equal(cfg.auth?.token, token);
  });

  it("keeps launching off on the HTTPS listener unless listen.launch is set", () => {
    assert.equal(loadConfig({ listen: { address: "0.0.0.0:5174" } }).listen?.launch, false);
    assert.equal(loadConfig({ listen: { launch: true } }).listen?.launch, true);
  });

  it("accepts agents entries and rejects unknown fields and bad ids", () => {
    const cfg = loadConfig({
      agents: { claude: { env: { A: "1" } }, goose: { name: "Goose", command: "goose" } },
    });
    assert.deepEqual(Object.keys(cfg.agents), ["claude", "goose"]);
    assert.throws(() => loadConfig({ agents: { claude: { cmd: "x" } } }));
    assert.throws(() => loadConfig({ agents: { "Bad Id": { name: "x", command: "x" } } }));
  });

  it("rejects setting only one of listen.tls.cert or key and invalid auth.token", () => {
    assert.throws(
      () => loadConfig({ listen: { tls: { cert: "/tmp/cert.pem" } } }),
      /Both listen\.tls\.cert and listen\.tls\.key/,
    );
    assert.throws(
      () => loadConfig({ auth: { token: "short" } }),
      /auth\.token must be a 16-128 character base64url string/,
    );
  });
});
