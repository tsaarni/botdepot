/** Unit tests for merging `config.yaml` `agents` over the built-in agents. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { builtinAgents, resolveAgentCommands } from "../../../src/server/agent-commands.ts";

const home = "/home/me";

describe("resolveAgentCommands", () => {
  it("lists the built-in agents when nothing is configured", () => {
    const agents = resolveAgentCommands({}, home);
    assert.deepEqual(
      agents.map((a) => a.id),
      Object.keys(builtinAgents),
    );
    assert.equal(agents[0]?.name, "Claude Code");
  });

  it("puts configured agents first in file order, then the remaining built-ins", () => {
    const agents = resolveAgentCommands(
      { kiro: {}, goose: { name: "Goose", command: "goose", args: ["acp"] } },
      home,
    );
    assert.deepEqual(
      agents.map((a) => a.id),
      ["kiro", "goose", "claude", "agy", "pi"],
    );
  });

  it("overrides only the fields set and hides disabled agents", () => {
    const agents = resolveAgentCommands(
      { claude: { env: { ANTHROPIC_API_KEY: "k" } }, pi: { enabled: false } },
      home,
    );
    const claude = agents.find((a) => a.id === "claude");
    assert.equal(claude?.command, "npx");
    assert.deepEqual(claude?.args, builtinAgents.claude?.args);
    assert.deepEqual(claude?.env, { ANTHROPIC_API_KEY: "k" });
    assert.equal(
      agents.some((a) => a.id === "pi"),
      false,
    );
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
