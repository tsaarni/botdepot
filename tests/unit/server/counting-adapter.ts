/** A mock agent adapter for `Session` tests that records the calls it gets. */
import type { AvailableCommand } from "../../../src/protocol/ws-ui.ts";
import type { AgentAdapter, RewindPoint, SteerOutcome } from "../../../src/server/agent-adapter.ts";

/**
 * A mock adapter that counts prompts, steers, `newSession()`, and `compact()` calls. `steer` sets
 * whether the agent can steer and how it answers; `canCompact` whether it can compact; `commands`
 * the extension commands it offers, each answering with a notice that names it and its args.
 */
export function countingAdapter(
  steer?: SteerOutcome | "refuse",
  { canCompact = false, commands = [] as string[] } = {},
) {
  const calls = {
    prompts: [] as string[],
    steers: [] as string[],
    newSessions: 0,
    compactions: 0,
    forks: [] as RewindPoint[],
    commands: [] as string[],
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
    extensionCommands: commands.map(
      (name): AvailableCommand => ({ name, description: name, builtin: true }),
    ),
    runCommand: async (name, args) => {
      calls.commands.push(`${name} ${args}`.trim());
      return { message: `ran ${name}`, details: args || undefined };
    },
    cancel: async () => {},
    setConfigOption: async () => {},
    close: () => {},
  };
  return { adapter, calls };
}
