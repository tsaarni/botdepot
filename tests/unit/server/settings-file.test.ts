/** Unit tests for reading and writing the settings page's view of `config.yaml`. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Settings } from "../../../src/protocol/rest-api.ts";
import { ensureAuthToken, readSettings, writeSettings } from "../../../src/server/settings-file.ts";

describe("settings file", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "botdepot-settings-"));
    file = path.join(dir, "config.yaml");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads defaults when the file does not exist", () => {
    assert.deepEqual(readSettings(file), {
      agents: [],
      prompts: { instructions: { enabled: true } },
      tools: "mcp",
      launch: true,
      ui: { colorScheme: "system", lineEditing: "readline", workSteps: "steps" },
      teamChat: { posts: 16, minutes: 30 },
      listen: { insecure: true },
    });
  });

  it("reads agents in file order with only the fields they set", () => {
    writeFileSync(
      file,
      [
        "agents:",
        "  kiro:",
        "    args: [acp]",
        "  claude: {}",
        "auth:",
        "  token: abcdefghijklmnop",
      ].join("\n"),
    );
    const settings = readSettings(file);
    assert.deepEqual(settings.agents, [{ id: "kiro", args: ["acp"] }, { id: "claude" }]);
    assert.equal(settings.authToken, "abcdefghijklmnop");
  });

  it("rewrites only the changed sections, so comments elsewhere stay", () => {
    writeFileSync(
      file,
      [
        "# Remote access",
        "listen:",
        "  address: 0.0.0.0:5174 # home network",
        "agents:",
        "  claude: {}",
        "",
      ].join("\n"),
    );
    const settings: Settings = {
      ...readSettings(file),
      agents: [{ id: "claude" }, { id: "goose", name: "Goose", command: "goose", env: { A: "1" } }],
      prompts: {
        instructions: { enabled: false, template: "Mine.\n{{#cli}}\nRun `botdepot`.\n{{/cli}}" },
      },
      tools: "cli",
      ui: { colorScheme: "light", lineEditing: "browser", workSteps: "tools" },
      teamChat: { posts: 32, minutes: 0 },
    };
    writeSettings(file, settings);
    const text = readFileSync(file, "utf8");
    assert.match(text, /# Remote access/);
    assert.match(text, /# home network/);
    assert.match(
      text,
      /^ui:\n {2}colorScheme: light\n {2}lineEditing: browser\n {2}workSteps: tools$/m,
    );
    assert.match(text, /^teamChat:\n {2}limits:\n {4}posts: 32\n {4}minutes: 0$/m);
    assert.deepEqual(readSettings(file), settings);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  it("removes sections that are back to their defaults", () => {
    writeFileSync(
      file,
      "prompts:\n  instructions:\n    enabled: false\ntools: cli\nlaunch:\n  enabled: false\nui:\n  colorScheme: dark\n  lineEditing: browser\nteamChat:\n  limits:\n    posts: 4\n",
    );
    writeSettings(file, {
      agents: [],
      prompts: { instructions: { enabled: true } },
      tools: "mcp",
      launch: true,
      ui: { colorScheme: "system", lineEditing: "readline", workSteps: "steps" },
      teamChat: { posts: 16, minutes: 30 },
      listen: { insecure: true },
    });
    assert.equal(readFileSync(file, "utf8").trim(), "{}");
  });

  it("rejects invalid settings and leaves the file as it was", () => {
    writeFileSync(file, "agents:\n  claude: {}\n");
    const before = readFileSync(file, "utf8");
    const base = readSettings(file);
    assert.throws(
      () => writeSettings(file, { ...base, agents: [{ id: "goose" }] }),
      /needs "name" and "command"/,
    );
    assert.throws(() => writeSettings(file, { ...base, agents: [{ id: "Bad Id" }] }));
    assert.throws(
      () => writeSettings(file, { ...base, agents: [{ id: "claude" }, { id: "claude" }] }),
      /used twice/,
    );
    assert.throws(() =>
      writeSettings(file, {
        ...base,
        listen: { tlsCert: "c.pem", insecure: false },
      }),
    );
    assert.throws(() => writeSettings(file, { ...base, authToken: "short" }));
    assert.throws(
      () =>
        writeSettings(file, {
          ...base,
          prompts: { instructions: { enabled: true, template: "{{#tools}}\nx" } },
        }),
      /prompts\.instructions\.template: \{\{#tools\}\} needs a matching marker/,
    );
    assert.throws(
      () =>
        writeSettings(file, {
          ...base,
          listen: { tlsCert: "c.pem", tlsKey: "k.pem", insecure: true },
        }),
      /listen.insecure/,
    );
    assert.equal(readFileSync(file, "utf8"), before);
  });

  it("generates auth.token once, keeping the rest of the file", () => {
    writeFileSync(file, "# my comment\ntools: cli\n");
    ensureAuthToken(file);
    const token = readSettings(file).authToken;
    assert.match(token ?? "", /^[A-Za-z0-9]{43}$/);
    assert.match(readFileSync(file, "utf8"), /# my comment\ntools: cli\n/);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    ensureAuthToken(file);
    assert.equal(readSettings(file).authToken, token);
  });
});
