/** Unit tests for resolving `config.yaml` `agents` with built-in defaults. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  builtinAgents,
  resolveAgentCommands,
  resolveLaunchEnv,
} from "../../../../src/server/agent/agent-commands.ts";

const home = "/home/me";

describe("resolveAgentCommands", () => {
  it("lists no agents when nothing is configured", () => {
    assert.deepEqual(resolveAgentCommands({}, home), []);
  });

  it("lists only configured agents, in file order", () => {
    const agents = resolveAgentCommands(
      { kiro: {}, goose: { name: "Goose", command: "goose", args: ["acp"] } },
      home,
    );
    assert.deepEqual(
      agents.map((a) => a.id),
      ["kiro", "goose"],
    );
    assert.equal(agents[0]?.name, "Kiro");
  });

  it("fills in a built-in agent's fields that are not set", () => {
    const [claude] = resolveAgentCommands({ claude: { env: { ANTHROPIC_API_KEY: "k" } } }, home);
    assert.equal(claude?.command, "npx");
    assert.deepEqual(claude?.args, builtinAgents.claude?.args);
    assert.deepEqual(claude?.env, { ANTHROPIC_API_KEY: "k" });
  });

  it("uses the built-in env unless the entry sets its own", () => {
    const [kiro] = resolveAgentCommands({ kiro: {} }, home);
    assert.deepEqual(kiro?.env, { KIRO_TRUST_CLASSIFIER_MODE: "enforce" });
    const [own] = resolveAgentCommands({ kiro: { env: { KIRO_HOME: "/k" } } }, home);
    assert.deepEqual(own?.env, { KIRO_HOME: "/k" });
  });

  it("expands ~ in command and args", () => {
    const [mock] = resolveAgentCommands(
      { mock: { name: "Mock", command: "~/bin/agent", args: ["~/x.ts", "a~b"] } },
      home,
    );
    assert.equal(mock?.command, "/home/me/bin/agent");
    assert.deepEqual(mock?.args, ["/home/me/x.ts", "a~b"]);
  });

  it("rejects a new agent without name or command", () => {
    assert.throws(
      () => resolveAgentCommands({ goose: { command: "goose" } }, home),
      /agents\.goose/,
    );
  });
});

describe("resolveLaunchEnv", () => {
  it("drops the variables of the server's script run but keeps the agent's own", () => {
    const [claude] = resolveAgentCommands({ claude: {} }, home);
    const [own] = resolveAgentCommands({ claude: { env: { NODE_ENV: "test" } } }, home);
    assert.ok(claude && own);
    const base = {
      NODE_ENV: "development",
      INIT_CWD: "/botdepot",
      npm_lifecycle_event: "dev",
      npm_package_name: "botdepot",
      npm_config_user_agent: "pnpm",
      npm_config_registry: "https://mirror",
      PATH: "/bin",
    };
    assert.deepEqual(resolveLaunchEnv(claude, "/", base, home), {
      npm_config_registry: "https://mirror",
      PATH: "/bin",
    });
    assert.equal(resolveLaunchEnv(own, "/", base, home).NODE_ENV, "test");
  });

  it("detects Pi's managed install unless overridden, opted out, or project-local", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "botdepot-pi-env-"));
    try {
      const fakeHome = path.join(tmp, "home");
      const cwd = path.join(tmp, "project");
      const managedPkg = path.join(
        fakeHome,
        ".pi",
        "agent",
        "install",
        "releases",
        "1.7.0",
        "node_modules",
        "@earendil-works",
        "pi-coding-agent",
      );
      mkdirSync(managedPkg, { recursive: true });
      mkdirSync(cwd, { recursive: true });
      writeFileSync(path.join(fakeHome, ".pi", "agent", "install", "current-version"), "1.7.0\n");

      const [pi] = resolveAgentCommands({ pi: {} }, fakeHome);
      assert.equal(resolveLaunchEnv(pi, cwd, {}, fakeHome).PI_ACP_PI_PACKAGE_DIR, managedPkg);

      // Respects explicit process.env value.
      assert.equal(
        resolveLaunchEnv(pi, cwd, { PI_ACP_PI_PACKAGE_DIR: "/custom" }, fakeHome)
          .PI_ACP_PI_PACKAGE_DIR,
        "/custom",
      );

      // Empty PI_ACP_PI_PACKAGE_DIR in agent.env opts out cleanly.
      const [optedOut] = resolveAgentCommands(
        { pi: { env: { PI_ACP_PI_PACKAGE_DIR: "" } } },
        fakeHome,
      );
      assert.equal(resolveLaunchEnv(optedOut, cwd, {}, fakeHome).PI_ACP_PI_PACKAGE_DIR, undefined);

      // Respects --pi-package-dir in args.
      const [withFlag] = resolveAgentCommands(
        { pi: { args: ["-y", "@openma/pi-acp", "--pi-package-dir", "/flag"] } },
        fakeHome,
      );
      assert.equal(resolveLaunchEnv(withFlag, cwd, {}, fakeHome).PI_ACP_PI_PACKAGE_DIR, undefined);

      // Respects a project-local install in cwd/node_modules.
      mkdirSync(path.join(cwd, "node_modules", "@earendil-works", "pi-coding-agent"), {
        recursive: true,
      });
      assert.equal(resolveLaunchEnv(pi, cwd, {}, fakeHome).PI_ACP_PI_PACKAGE_DIR, undefined);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
