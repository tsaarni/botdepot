/**
 * Agent-specific adaptation profiles selected from ACP `initialize` capabilities. A profile records
 * behavior an agent supports but does not advertise, verified in `docs/acp-capabilities-<agent>.md`.
 */
import type * as acp from "@agentclientprotocol/sdk/unstable";

/**
 * How a message reaches a running turn: `_session/steering` (advertised by `_meta.steering`),
 * Kiro's `_session/steer`, or a second `session/prompt` that the agent folds into the turn.
 */
export type SteerRoute = "steering-ext" | "steer-ext" | "concurrent-prompt";

export interface AgentProfile {
  /** Stable identifier of the profile. */
  readonly id: string;
  match(init: acp.InitializeResponse, command: string): boolean;
  /** How orientation is delivered for this agent when enabled in `AppConfig`. */
  readonly orientation: "meta" | "first-prompt";
  /** Optional `_meta` payload sent on `session/new` when `orientation === "meta"`. */
  sessionNewMeta?(orientationPrompt: string): Record<string, unknown>;
  /** Steering the agent supports without advertising it. */
  readonly steer?: SteerRoute;
}

interface AntigravityMeta {
  antigravity?: {
    systemPrompt?: {
      append?: boolean;
    };
  };
}

const antigravityProfile: AgentProfile = {
  id: "antigravity",
  match(init) {
    const meta = (init.agentCapabilities as { _meta?: AntigravityMeta } | undefined)?._meta;
    return meta?.antigravity?.systemPrompt?.append === true;
  },
  orientation: "meta",
  // docs/acp-capabilities-agy.md "Steering": a second prompt joins the running turn.
  steer: "concurrent-prompt",
  sessionNewMeta(orientationPrompt) {
    return {
      antigravity: {
        systemPrompt: {
          append: orientationPrompt,
        },
      },
    };
  },
};

const kiroProfile: AgentProfile = {
  id: "kiro",
  match(init) {
    const meta = (init.agentCapabilities as { _meta?: { kiro?: unknown } } | undefined)?._meta;
    return meta?.kiro !== undefined;
  },
  orientation: "first-prompt",
  // docs/acp-capabilities-kiro.md §8: `_session/steer` is handled but not in `extensionMethods`.
  steer: "steer-ext",
};

const genericProfile: AgentProfile = {
  id: "generic",
  match() {
    return true;
  },
  orientation: "first-prompt",
};

const profiles: readonly AgentProfile[] = [antigravityProfile, kiroProfile, genericProfile];

/** Select the first matching agent profile from ACP `initialize` metadata, falling back to `generic`. */
export function resolveAgentProfile(init: acp.InitializeResponse, command: string): AgentProfile {
  return profiles.find((profile) => profile.match(init, command)) ?? genericProfile;
}
