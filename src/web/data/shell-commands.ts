/** Shell command lines the UI shows for running agents by hand: word quoting, `attach`, and continuing a session. */
import type { LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";
import { cliCommand } from "../../shared/cli-command.ts";

/** Quote a shell word with single quotes unless it only holds safe characters. */
export function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

/** `cd` to the session's directory, then continue the session with the same agent. */
export function continueCommand(
  session: Pick<SessionInfo, "id" | "displayCwd" | "command" | "args">,
): string {
  const args = ["attach", "--continue", session.id, "--", session.command, ...session.args];
  const attach = [cliCommand, ...args.map(shellQuote)].join(" ");
  return `cd ${shellDirectory(session.displayCwd)} && ${attach}`;
}

/** A `cd` argument for `SessionInfo.displayCwd`: `~` stays unquoted so the agent's host expands it. */
function shellDirectory(displayCwd: string): string {
  if (displayCwd === "~") return "~";
  if (displayCwd.startsWith("~/")) return `~/${shellQuote(displayCwd.slice(2))}`;
  return shellQuote(displayCwd);
}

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
