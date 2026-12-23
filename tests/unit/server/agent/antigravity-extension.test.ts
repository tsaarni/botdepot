/**
 * Unit tests for the Antigravity extension. The fixtures are shaped like what `agy acp` sent in live
 * sessions (`docs/acp-capabilities-agy.md`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { antigravityExtension } from "../../../../src/server/agent/antigravity-extension.ts";

const hooks = antigravityExtension.open({} as acp.InitializeResponse, {
  request: async () => ({}) as never,
});

function permission(title: string, rawInput: unknown): acp.RequestPermissionRequest {
  return {
    sessionId: "s1",
    toolCall: { toolCallId: "c1", title, rawInput },
    options: [],
  } as unknown as acp.RequestPermissionRequest;
}

describe("antigravityExtension", () => {
  it("reads the shell command from `CommandLine`", () => {
    assert.deepEqual(hooks.toolCall?.({ rawInput: { CommandLine: " ls -la " } }), {
      command: "ls -la",
    });
    assert.deepEqual(hooks.toolCall?.({ rawInput: { Path: "a.ts" } }), {});
    assert.deepEqual(hooks.permissionPrompt?.(permission("ls", { CommandLine: "ls" })), {
      command: "ls",
    });
  });

  it("names the MCP tool and its server in a permission request", () => {
    const title = (input: unknown) =>
      hooks.permissionPrompt?.(permission("MCP Tool navigate_page", input));
    assert.deepEqual(title({ ServerName: "chrome-devtools", ToolName: "navigate_page" }), {
      title: "MCP Tool chrome-devtools/navigate_page",
      mcpTool: { server: "chrome-devtools", name: "navigate_page" },
    });
    assert.deepEqual(title({ ServerName: "chrome-devtools" }), {});
  });
});
