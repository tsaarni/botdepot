/** The agents the server can launch: the `config.yaml` `agents`, filled in from built-in defaults. */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentConfig } from "../base/config.ts";
import { expandTilde } from "../base/home-path.ts";

/** An agent the server can launch, by its `agents.<id>` key. */
export interface AgentCommand {
  id: string;
  name: string;
  command: string;
  args: string[];
  /**
   * Added to the server's environment when the agent starts; these values win over the server's.
   */
  env: Record<string, string>;
}

type BuiltinAgent = Omit<AgentCommand, "id">;

/** Defaults for the built-in agents, by `agents.<id>` key. */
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
  copilot: { name: "Copilot", command: "copilot", args: ["--acp"], env: {} },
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

const PI_PACKAGE = path.join("node_modules", "@earendil-works", "pi-coding-agent");
const PI_VERSION_RE = /^[0-9A-Za-z._+-]+$/;

/**
 * Locate Pi's managed-installer package (`~/.pi/agent/install/releases/<ver>/node_modules/...`)
 * when present, so `@openma/pi-acp` can load it without manual configuration.
 */
function findManagedPiPackage(home: string): string | undefined {
  const versionFile = path.join(home, ".pi", "agent", "install", "current-version");
  if (!existsSync(versionFile)) return undefined;
  let version: string;
  try {
    version = readFileSync(versionFile, "utf8").trim();
  } catch {
    return undefined;
  }
  if (!version || version === "." || version === ".." || !PI_VERSION_RE.test(version)) {
    return undefined;
  }
  const pkgDir = path.join(home, ".pi", "agent", "install", "releases", version, PI_PACKAGE);
  return existsSync(pkgDir) ? pkgDir : undefined;
}

/**
 * Whether a variable is one that Vite or `pnpm run` adds to the server process in `pnpm dev`.
 * They describe BotDepot's own script run: `NODE_ENV=development` turns the agent's builds into
 * development builds, and the rest point tools at BotDepot's package and directory.
 */
function isRunScriptVariable(name: string): boolean {
  return (
    /^npm_(lifecycle|package)_/.test(name) ||
    [
      "NODE_ENV",
      "NODE",
      "INIT_CWD",
      "PNPM_SCRIPT_SRC_DIR",
      "pnpm_config_verify_deps_before_run",
      "npm_command",
      "npm_execpath",
      "npm_node_execpath",
      "npm_config_user_agent",
      "npm_config_local_prefix",
    ].includes(name)
  );
}

/**
 * Build the environment for launching `agent` in `cwd`: the server's environment without the
 * variables of its own script run (`isRunScriptVariable`), then the agent's `env`. For the
 * built-in `pi` agent, fills in `PI_ACP_PI_PACKAGE_DIR` from Pi's managed installer unless
 * explicitly configured, passed via `--pi-package-dir`, or present in `cwd/node_modules`.
 */
export function resolveLaunchEnv(
  agent: AgentCommand,
  cwd: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  home = os.homedir(),
): Record<string, string | undefined> {
  const inherited = Object.fromEntries(
    Object.entries(baseEnv).filter(([name]) => !isRunScriptVariable(name)),
  );
  const env: Record<string, string | undefined> = { ...inherited, ...agent.env };
  if (agent.id !== "pi") return env;
  if (Object.hasOwn(agent.env, "PI_ACP_PI_PACKAGE_DIR")) {
    if (!agent.env.PI_ACP_PI_PACKAGE_DIR) delete env.PI_ACP_PI_PACKAGE_DIR;
    return env;
  }
  if (env.PI_ACP_PI_PACKAGE_DIR) return env;
  if (agent.args.some((a) => a === "--pi-package-dir" || a.startsWith("--pi-package-dir="))) {
    return env;
  }
  if (existsSync(path.join(cwd, PI_PACKAGE))) return env;
  const managed = findManagedPiPackage(home);
  if (managed) env.PI_ACP_PI_PACKAGE_DIR = managed;
  return env;
}
