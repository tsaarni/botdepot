/** Pure slash-command matching for the composer popup: which command name is typed, and its matches. */
import type { AvailableCommand } from "../protocol/ws-ui.ts";

/** The command name typed so far, or `null` unless the whole draft is a single `/word`. */
export function commandQuery(draft: string): string | null {
  const match = /^\/(\S*)$/.exec(draft);
  return match ? match[1] : null;
}

/** Commands whose name starts with the query, then those that contain it, each in the agent's order. */
export function matchCommands(commands: AvailableCommand[], query: string): AvailableCommand[] {
  const q = query.toLowerCase();
  const starts: AvailableCommand[] = [];
  const contains: AvailableCommand[] = [];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (name.startsWith(q)) starts.push(command);
    else if (name.includes(q)) contains.push(command);
  }
  return [...starts, ...contains];
}

/** The draft after completing a command: its name and a space, ready for input. */
export function completeCommand(command: AvailableCommand): string {
  return `/${command.name} `;
}

/** The command whose input hint applies to the draft: `/name ` with nothing typed after it yet. */
export function pendingInputHint(commands: AvailableCommand[], draft: string): string | undefined {
  const match = /^\/(\S+) $/.exec(draft);
  if (!match) return undefined;
  return commands.find((c) => c.name === match[1])?.inputHint;
}
