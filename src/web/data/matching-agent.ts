/** `matchingAgent`: the launchable agent that runs a session's exact command and arguments. */
import type { LaunchAgent, SessionInfo } from "../../protocol/ws-ui.ts";

/** The agent in `agents` with exactly the session's command and arguments, if any. */
export function matchingAgent(
  agents: readonly LaunchAgent[],
  session: Pick<SessionInfo, "command" | "args">,
): LaunchAgent | undefined {
  return agents.find(
    (a) =>
      a.command === session.command &&
      a.args.length === session.args.length &&
      a.args.every((arg, i) => arg === session.args[i]),
  );
}
