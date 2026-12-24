/**
 * The Antigravity (`agy`) extension: adds the instructions to the system prompt, steers by sending
 * a second prompt during the turn, and reads agy's own tool input names.
 */

import type { AgentPermissionPrompt } from "./agent.ts";
import { type AgentExtension, commandField, nonEmpty, record } from "./agent-extension.ts";

export const antigravityExtension: AgentExtension = {
  id: "antigravity",
  match(init) {
    return record(init.agentCapabilities?._meta, "antigravity", "systemPrompt")?.append === true;
  },
  open() {
    return {
      // docs/acp-capabilities-agy.md "Steering": a second prompt joins the running turn.
      steer: "concurrent-prompt",
      instructionsMeta(instructions, request) {
        return request === "new"
          ? { antigravity: { systemPrompt: { append: instructions } } }
          : undefined;
      },
      toolCall(update) {
        return commandField(update.rawInput, "CommandLine");
      },
      permissionPrompt(params) {
        return {
          ...commandField(params.toolCall?.rawInput, "CommandLine"),
          ...mcpToolFields(params.toolCall?.rawInput),
        };
      },
    };
  },
};

/**
 * agy titles an MCP permission request `MCP Tool <tool>` and puts the server in `rawInput`: name the
 * tool for policies, and title it `MCP Tool <server>/<tool>` so the user sees which server asks.
 */
function mcpToolFields(rawInput: unknown): Partial<AgentPermissionPrompt> {
  const input = record(rawInput);
  const server = nonEmpty(input?.ServerName);
  const name = nonEmpty(input?.ToolName);
  return server && name ? { title: `MCP Tool ${server}/${name}`, mcpTool: { server, name } } : {};
}
