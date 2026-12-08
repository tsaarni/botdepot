/** The shell command that reattaches an ended session's agent in its directory. */
import type { SessionInfo } from "../protocol/ws-ui.ts";
import { cliCommand } from "../shared/cli-command.ts";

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
