/** Unit tests for the Zod-validated AppConfig registry. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../../../../src/server/base/config.ts";

describe("loadConfig", () => {
  // An empty config dir, so the user's own config.yaml never changes the results.
  const prevConfigDir = process.env.BOTDEPOT_CONFIG_DIR;
  let dir = "";
  before(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-config-"));
    process.env.BOTDEPOT_CONFIG_DIR = dir;
  });
  after(() => {
    if (prevConfigDir === undefined) delete process.env.BOTDEPOT_CONFIG_DIR;
    else process.env.BOTDEPOT_CONFIG_DIR = prevConfigDir;
    rmSync(dir, { recursive: true, force: true });
  });

  it("defaults to localhost-only (no listen config) with instructions enabled", () => {
    const cfg = loadConfig();
    assert.equal(cfg.prompts.instructions.enabled, true);
    assert.equal(cfg.listen, undefined);
    assert.equal(cfg.auth, undefined);
  });

  it("allows configuring listen.address, listen.tls, auth.token, and instructions", () => {
    const token = "t".repeat(43);
    const cfg = loadConfig({
      prompts: { instructions: { enabled: false } },
      listen: { address: "0.0.0.0:5174", insecure: false, tls: {} },
      auth: { token },
    });
    assert.equal(cfg.prompts.instructions.enabled, false);
    assert.equal(cfg.listen?.address, "0.0.0.0:5174");
    assert.deepEqual(cfg.listen?.tls, {});
    assert.equal(cfg.auth?.token, token);
  });

  it("serves plain HTTP unless listen.insecure is false, and refuses TLS paths without it", () => {
    assert.equal(loadConfig({ listen: { address: "0.0.0.0:5174" } }).listen?.insecure, true);
    assert.equal(loadConfig({ listen: { insecure: false } }).listen?.insecure, false);
    assert.throws(
      () => loadConfig({ listen: { tls: { cert: "c.pem", key: "k.pem" } } }),
      /listen.insecure: false/,
    );
  });

  it("lets the web UI launch agents unless launch.enabled is false", () => {
    assert.equal(loadConfig().launch.enabled, true);
    assert.equal(loadConfig({ launch: { enabled: false } }).launch.enabled, false);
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
      /auth\.token must be 6-128 letters and digits/,
    );
    assert.throws(
      () => loadConfig({ auth: { token: `${"a".repeat(20)}_underscore` } }),
      /letters and digits/,
    );
  });
});
