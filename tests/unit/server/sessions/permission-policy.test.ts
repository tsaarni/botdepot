/** Unit tests for permission policies. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mcpAllowPolicy } from "../../../../src/server/sessions/permission-policy.ts";

describe("mcpAllowPolicy", () => {
  const policy = mcpAllowPolicy([{ tool: "mcpuppet/*" }, { tool: "github/get_*" }]);
  const decide = (server: string, name: string) =>
    policy({ title: "", options: [], mcpTool: { server, name } });

  it("allows the MCP tools a rule names", () => {
    assert.equal(decide("mcpuppet", "fetch_url"), "allow");
    assert.equal(decide("github", "get_issue"), "allow");
  });

  it("leaves other tools and requests without an MCP tool to the user", () => {
    assert.equal(decide("github", "create_issue"), undefined);
    assert.equal(decide("mcpuppet-evil", "fetch_url"), undefined);
    assert.equal(decide("x", "mcpuppet/fetch_url"), undefined);
    assert.equal(policy({ title: "ls", options: [] }), undefined);
  });
});
