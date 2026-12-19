/** The `attach` commands the start screen offers for running an agent by hand. */
import type { LaunchAgent } from "../../protocol/ws-ui.ts";
import { cliCommand } from "../../shared/cli-command.ts";
import { shellQuote } from "../shell-quote.ts";

/**
 * `attach` for `agent` (a placeholder when none is configured), after its `attachEnv`
 * assignments; with `connect`, the `--connect` and `--auth` options that reach the server without
 * reading `server.json`.
 */
export function attachCommand(
  agent: Pick<LaunchAgent, "command" | "args" | "attachEnv"> | undefined,
  connect?: { url: string; auth: string },
): string {
  const options = connect ? ["--connect", connect.url, "--auth", connect.auth] : [];
  const env = Object.entries(agent?.attachEnv ?? {}).map(([k, v]) => `${k}=${shellQuote(v)}`);
  const attach = [cliCommand, ...["attach", ...options, "--"].map(shellQuote)].join(" ");
  const head = [...env, attach].join(" ");
  const tail = agent ? [agent.command, ...agent.args].map(shellQuote).join(" ") : "<agent command>";
  return `${head} ${tail}`;
}
