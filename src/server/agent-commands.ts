/** The agents the server can launch: built-in agents merged with `config.yaml` `agents`. */
import os from "node:os";
import type { AgentConfig } from "./config.ts";
import { expandTilde } from "./home-path.ts";

/** An agent the server can launch, by its `agents.<id>` key. */
export interface AgentCommand {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** Set over the server's environment when the agent starts. */
  env: Record<string, string>;
}

type BuiltinAgent = Omit<AgentCommand, "id" | "env">;

/** The agents listed in docs/DESIGN.md "Agent compatibility", in the order the launch form shows them. */
export const builtinAgents: Record<string, BuiltinAgent> = {
  claude: {
    name: "Claude Code",
    command: "npx",
    args: ["-y", "@agentclientprotocol/claude-agent-acp"],
  },
  kiro: { name: "Kiro", command: "kiro-cli", args: ["acp", "--agent-engine", "v3"] },
  agy: { name: "Antigravity", command: "agy", args: ["acp"] },
  pi: { name: "Pi", command: "npx", args: ["-y", "@openma/pi-acp"] },
};

/**
 * Merge `config.yaml` `agents` over the built-in agents: configured agents first in file order,
 * then the remaining built-ins. A field set in the config replaces the built-in's field, `env`
 * merges key by key, and `enabled: false` removes the agent. Throws when a new agent lacks
 * `name` or `command`.
 */
export function resolveAgentCommands(
  configured: Readonly<Record<string, AgentConfig>>,
  home = os.homedir(),
): AgentCommand[] {
  const ids = [
    ...Object.keys(configured),
    ...Object.keys(builtinAgents).filter((id) => !(id in configured)),
  ];
  const agents: AgentCommand[] = [];
  for (const id of ids) {
    const entry = configured[id] ?? {};
    if (entry.enabled === false) continue;
    const builtin = builtinAgents[id];
    const name = entry.name ?? builtin?.name;
    const command = entry.command ?? builtin?.command;
    if (!name || !command) {
      throw new Error(`config.yaml agents.${id}: a new agent needs "name" and "command"`);
    }
    agents.push({
      id,
      name,
      command: expandTilde(command, home),
      args: (entry.args ?? builtin?.args ?? []).map((arg) => expandTilde(arg, home)),
      env: { ...entry.env },
    });
  }
  return agents;
}
