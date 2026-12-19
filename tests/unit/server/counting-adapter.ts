/** A mock agent adapter for `Session` tests that records the calls it gets. */
import type { AvailableCommand } from "../../../src/protocol/ws-ui.ts";
import type { AgentAdapter, RewindPoint, SteerOutcome } from "../../../src/server/agent-adapter.ts";

/**
 * A mock adapter that records prompts, steers, `newSession()`, `reopen()`, and extension command
 * calls. `steer` sets whether the agent can steer and how it answers; `commands` the extension
 * commands it offers, each answering with a notice that names it and its args; `canRestore`
 * whether it can reopen earlier sessions.
 */
export function countingAdapter(
  steer?: SteerOutcome | "refuse",
  { commands = [] as string[], canRestore = false } = {},
) {
  const calls = {
    prompts: [] as string[],
    steers: [] as string[],
    newSessions: 0,
    forks: [] as RewindPoint[],
    reopens: [] as string[],
    commands: [] as string[],
  };
  const adapter: AgentAdapter = {
    agentName: "mock",
    agentId: "mock",
    features: {
      canSteer: steer !== undefined,
      canRestore,
      canFork: true,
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
      (adapter as { acpSessionId: string }).acpSessionId = `agent-${calls.newSessions + 1}`;
      return [];
    },
    forkAt: async (point) => {
      calls.forks.push(point);
      return [];
    },
    reopen: async (acpSessionId) => {
      calls.reopens.push(acpSessionId);
      (adapter as { acpSessionId: string }).acpSessionId = acpSessionId;
      return [];
    },
    readQuota: async () => [],
    extensionCommands: commands.map(
      (name): AvailableCommand => ({ name, description: name, kind: "botdepot" }),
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
