/** The agents the server can launch: the `config.yaml` `agents`, filled in from built-in defaults. */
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

type BuiltinAgent = Omit<AgentCommand, "id">;

/** Defaults for the agents listed in docs/DESIGN.md "Agent compatibility", by `agents.<id>` key. */
export const builtinAgents: Record<string, BuiltinAgent> = {
  claude: {
    name: "Claude Code",
    command: "npx",
    args: ["-y", "@agentclientprotocol/claude-agent-acp"],
    env: {},
  },
  kiro: {
    name: "Kiro",
    command: "kiro-cli",
    args: ["acp", "--agent-engine", "v3"],
    // Offers the "Approve for me" option; `kiro-cli acp` does not set it for its engine.
    env: { KIRO_TRUST_CLASSIFIER_MODE: "enforce" },
  },
  agy: { name: "Antigravity", command: "agy", args: ["acp"], env: {} },
  pi: { name: "Pi", command: "npx", args: ["-y", "@openma/pi-acp"], env: {} },
};

/**
 * Resolve `config.yaml` `agents` in file order. Only configured agents are listed; an entry whose
 * id is a built-in takes the built-in's fields it does not set (`env` as a whole). Throws when an agent that is not
 * built in lacks `name` or `command`.
 */
export function resolveAgentCommands(
  configured: Readonly<Record<string, AgentConfig>>,
  home = os.homedir(),
): AgentCommand[] {
  const agents: AgentCommand[] = [];
  for (const [id, entry] of Object.entries(configured)) {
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
      env: { ...(entry.env ?? builtin?.env) },
    });
  }
  return agents;
}
