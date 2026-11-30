/** Unit tests for resolving `config.yaml` `agents` with built-in defaults. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { builtinAgents, resolveAgentCommands } from "../../../src/server/agent-commands.ts";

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
