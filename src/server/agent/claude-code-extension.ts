/**
 * The Claude Code (`@agentclientprotocol/claude-agent-acp`) extension: the MCP tool a permission
 * request is for, and the end of work Claude Code takes up on its own. See
 * `docs/acp-capabilities-claude-code.md`.
 */
import { type AgentExtension, nonEmpty, record } from "./agent-extension.ts";

export const claudeCodeExtension: AgentExtension = {
  id: "claude-code",
  match(init) {
    return init.agentInfo?.name === "@agentclientprotocol/claude-agent-acp";
  },
  open() {
    return {
      endsBackgroundTurn(update) {
        // Claude Code marks the last `usage_update` of each round of work with `_claude/origin`,
        // including work it starts itself when a background task finishes.
        return (
          update.sessionUpdate === "usage_update" &&
          record(update._meta)?.["_claude/origin"] !== undefined
        );
      },
      permissionPrompt(params) {
        // An MCP tool's `toolName` is `mcp__<server>__<tool>`, the server ending at the first `__`
        // and with characters outside `[A-Za-z0-9_-]` replaced; `mcpServer.name` is the real name.
        const meta = record(params.toolCall?._meta, "claudeCode");
        const toolName = meta?.toolName;
        const match = typeof toolName === "string" ? /^mcp__(.+?)__(.+)$/.exec(toolName) : null;
        if (!match) return {};
        const server = nonEmpty(record(meta?.mcpServer)?.name) ?? match[1];
        return { mcpTool: { server, name: match[2] } };
      },
    };
  },
};
