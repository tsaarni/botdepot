/** Policies that answer agent permission requests before the user sees them. */
import type { AgentPermissionPrompt } from "../agent/agent.ts";
import { isAutoApprovedToolRequest } from "./tools.ts";

/**
 * Answers a permission request with the id of one of its options; undefined leaves it to the next
 * policy or the user. Policies see the whole agent-neutral request, so later ones can match more
 * than MCP tools.
 */
export type PermissionPolicy = (req: AgentPermissionPrompt) => string | undefined;

/**
 * Allows BotDepot's own tools that need no approval: once if the request offers it, else by any
 * option that does not reject.
 */
export const allowBuiltinTools: PermissionPolicy = (req) => {
  if (!isAutoApprovedToolRequest(req)) return undefined;
  const option =
    optionOfKind(req, "allow_once") ??
    optionOfKind(req, "allow_always") ??
    req.options.find((o) => !o.kind?.startsWith("reject"));
  return option?.optionId;
};

/**
 * A policy that allows the MCP tools `rules` name as `server/name`, where `*` matches within one
 * part. It only allows once, so a request without that option goes to the user.
 */
export function mcpAllowPolicy(rules: readonly { tool: string }[]): PermissionPolicy {
  const patterns = rules.map((r) => toolGlob(r.tool));
  return (req) => {
    const tool = req.mcpTool && `${req.mcpTool.server}/${req.mcpTool.name}`;
    if (!tool || !patterns.some((re) => re.test(tool))) return undefined;
    return optionOfKind(req, "allow_once")?.optionId;
  };
}

function optionOfKind(req: AgentPermissionPrompt, kind: string) {
  return req.options.find((o) => o.kind === kind);
}

function toolGlob(pattern: string): RegExp {
  const body = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${body}$`);
}
