/**
 * The Antigravity (`agy`) extension: instructions as an appended system prompt, prompt-folding
 * steering, and agy's own tool input names.
 */
import { type AgentExtension, record } from "./agent-extension.ts";

export const antigravityExtension: AgentExtension = {
  id: "antigravity",
  match(init) {
    const meta = record(record(init.agentCapabilities?._meta)?.antigravity);
    return record(meta?.systemPrompt)?.append === true;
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
        return commandLine(update.rawInput);
      },
      permissionPrompt(params) {
        return {
          ...commandLine(params.toolCall?.rawInput),
          ...mcpTitle(params.toolCall?.rawInput),
        };
      },
    };
  },
};

/** agy names a shell command `CommandLine`. */
function commandLine(rawInput: unknown): { command?: string } {
  const value = record(rawInput)?.CommandLine;
  const command = typeof value === "string" ? value.trim() : "";
  return command ? { command } : {};
}

/**
 * agy titles an MCP permission request `MCP Tool <tool>` and puts the server in `rawInput`; title it
 * `MCP Tool <server>/<tool>` so the user sees which server asks.
 */
function mcpTitle(rawInput: unknown): { title?: string } {
  const input = record(rawInput);
  const server = input?.ServerName;
  const tool = input?.ToolName;
  return typeof server === "string" && server && typeof tool === "string" && tool
    ? { title: `MCP Tool ${server}/${tool}` }
    : {};
}
