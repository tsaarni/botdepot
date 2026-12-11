/** The known agent extensions, the generic fallback, and the opt-ins BotDepot sends in `initialize`. */
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentExtension } from "./agent-extension.ts";
import { antigravityExtension } from "./antigravity-extension.ts";
import { claudeCodeExtension } from "./claude-code-extension.ts";
import { copilotExtension } from "./copilot-extension.ts";
import { kiroExtension } from "./kiro-extension.ts";
import { piExtension } from "./pi-extension.ts";

/** Standard ACP only. */
const genericExtension: AgentExtension = {
  id: "generic",
  match: () => true,
  open: () => ({}),
};

const extensions: readonly AgentExtension[] = [
  antigravityExtension,
  claudeCodeExtension,
  copilotExtension,
  kiroExtension,
  piExtension,
];

/** The first extension that matches the `initialize` response, else the generic one. */
export function resolveAgentExtension(init: acp.InitializeResponse): AgentExtension {
  return extensions.find((ext) => ext.match(init)) ?? genericExtension;
}

/** Every extension's `clientMeta`, merged by top-level vendor key. */
export function clientCapabilityMeta(): Record<string, unknown> {
  return Object.assign({}, ...extensions.map((ext) => ext.clientMeta ?? {}));
}
