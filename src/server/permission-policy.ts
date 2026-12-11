/** Policies that answer agent permission requests before the user sees them. */
import type { AgentPermissionPrompt } from "./agent-adapter.ts";

/**
 * Answers a permission request: `allow` lets it run once, undefined leaves it to the next policy or
 * the user. Policies see the whole agent-neutral request, so later ones can match more than MCP tools.
 */
export type PermissionPolicy = (req: AgentPermissionPrompt) => "allow" | undefined;

/** A policy that allows the MCP tools `rules` name as `server/name`, where `*` matches within one part. */
export function mcpAllowPolicy(rules: readonly { tool: string }[]): PermissionPolicy {
  const patterns = rules.map((r) => toolGlob(r.tool));
  return ({ mcpTool }) =>
    mcpTool && patterns.some((re) => re.test(`${mcpTool.server}/${mcpTool.name}`))
      ? "allow"
      : undefined;
}

function toolGlob(pattern: string): RegExp {
  const body = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${body}$`);
}
