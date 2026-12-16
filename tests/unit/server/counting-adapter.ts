/** A mock agent adapter for `Session` tests that records the calls it gets. */
import type { AgentAdapter, RewindPoint, SteerOutcome } from "../../../src/server/agent-adapter.ts";

/**
 * A mock adapter that counts prompts, steers, `newSession()`, and `compact()` calls. `steer` sets
 * whether the agent can steer and how it answers; `canCompact` whether it can compact.
 */
export function countingAdapter(steer?: SteerOutcome | "refuse", { canCompact = false } = {}) {
  const calls = {
    prompts: [] as string[],
    steers: [] as string[],
    newSessions: 0,
    compactions: 0,
    forks: [] as RewindPoint[],
  };
  const adapter: AgentAdapter = {
    agentName: "mock",
    agentId: "mock",
    features: {
      canSteer: steer !== undefined,
      canRestore: false,
      canFork: true,
      canCompact,
      canReadQuota: false,
      acceptedAttachmentTypes: [],
    },
    initialConfigOptions: [],
    acpSessionId: "agent-1",
    sendPrompt: async (text) => {
      calls.prompts.push(text);
    },
    steer: async (text) => {
      calls.steers.push(text);
      if (steer === "refuse") throw new Error("busy");
      return steer ?? "delivered";
    },
    newSession: async () => {
      calls.newSessions++;
      return [];
    },
    forkAt: async (point) => {
      calls.forks.push(point);
      return [];
    },
    compact: async () => {
      calls.compactions++;
    },
    readQuota: async () => [],
    cancel: async () => {},
    setConfigOption: async () => {},
    close: () => {},
  };
  return { adapter, calls };
}
