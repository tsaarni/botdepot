/** Unit tests for picking an agent extension and the opt-ins sent in `initialize`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import {
  clientCapabilityMeta,
  resolveAgentExtension,
} from "../../../../src/server/agent/extension-registry.ts";

const conn = { request: async () => ({}) as never };

function init(agentCapabilities: Record<string, unknown>): acp.InitializeResponse {
  return { protocolVersion: 1, agentCapabilities } as unknown as acp.InitializeResponse;
}

describe("resolveAgentExtension", () => {
  it("picks antigravity by its systemPrompt.append capability", () => {
    const res = init({ _meta: { antigravity: { systemPrompt: { append: true } } } });
    const ext = resolveAgentExtension(res);
    assert.equal(ext.id, "antigravity");
    const hooks = ext.open(res, conn);
    assert.equal(hooks.steer, "concurrent-prompt");
    assert.deepEqual(hooks.instructionsMeta?.("hello", "new"), {
      antigravity: { systemPrompt: { append: "hello" } },
    });
    assert.equal(hooks.instructionsMeta?.("hello", "load"), undefined);
  });

  it("picks kiro by `agentCapabilities._meta.kiro`", () => {
    const res = init({ _meta: { kiro: {} } });
    assert.equal(resolveAgentExtension(res).id, "kiro");
  });

  it("picks pi by `agentCapabilities._meta.pi`", () => {
    const res = init({ _meta: { pi: { version: "0.1.9" } } });
    assert.equal(resolveAgentExtension(res).id, "pi");
  });

  it("picks copilot by `agentInfo.name`, as it advertises no vendor `_meta`", () => {
    const res = {
      ...init({ loadSession: true }),
      agentInfo: { name: "Copilot", version: "1.0.122" },
    };
    assert.equal(resolveAgentExtension(res).id, "copilot");
  });

  it("picks claude-code by `agentInfo.name` and names the MCP tool of a permission request", () => {
    const res = {
      ...init({ loadSession: true }),
      agentInfo: { name: "@agentclientprotocol/claude-agent-acp", version: "0.117.1" },
    };
    const ext = resolveAgentExtension(res);
    assert.equal(ext.id, "claude-code");
    // Shaped like the 0.117.1 request in docs/acp-capabilities-claude-code.md.
    const params = (claudeCode: Record<string, unknown>) =>
      ({
        sessionId: "s1",
        toolCall: { toolCallId: "c1", title: "probe: echo", _meta: { claudeCode } },
        options: [],
      }) as unknown as acp.RequestPermissionRequest;
    const hooks = ext.open(res, conn);
    const mcpServer = { name: "my tools", source: "dynamic" };
    assert.deepEqual(
      hooks.permissionPrompt?.(params({ toolName: "mcp__my_tools__echo", mcpServer })),
      {
        mcpTool: { server: "my tools", name: "echo" },
      },
    );
    assert.deepEqual(hooks.permissionPrompt?.(params({ toolName: "mcp__probe__echo" })), {
      mcpTool: { server: "probe", name: "echo" },
    });
    assert.deepEqual(hooks.permissionPrompt?.(params({ toolName: "Bash" })), {});
  });

  it("falls back to standard ACP only", () => {
    const res = init({});
    const ext = resolveAgentExtension(res);
    assert.equal(ext.id, "generic");
    assert.deepEqual(ext.open(res, conn), {});
  });
});

describe("clientCapabilityMeta", () => {
  it("declares Kiro's Approve for me, questions, and hooks, and Copilot's interactive opt-ins", () => {
    assert.deepEqual(clientCapabilityMeta(), {
      "github.com/copilot": { interactive: true },
      kiro: { approveForMeOption: true, userInput: true, hooks: { enabled: true, v2: true } },
    });
  });
});
