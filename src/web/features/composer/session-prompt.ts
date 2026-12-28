/** `sessionPrompt`, the composer's empty prompt text: the session state in a few words. */

import type { SessionStatus } from "../../../protocol/ws-ui.ts";
import { isStopped } from "../../../shared/session-status.ts";

/**
 * Short enough for one line on a phone; the card above says what a session waits for. Ended and failed sessions show the continue card instead of the composer.
 */
const prompts: Record<Exclude<SessionStatus, "ended" | "error">, string> = {
  idle: "Message the agent…",
  connecting: "Connecting to agent…",
  running: "Working · queue a follow-up…",
  waiting_permission: "Waiting · queue a follow-up…",
  waiting_input: "Waiting · queue a follow-up…",
  disconnected: "Reconnecting · queue a follow-up…",
};

/** The placeholder for a live session's status; an ended one reads as read-only. */
export function sessionPrompt(status: SessionStatus): string {
  return isStopped(status) ? "Read-only transcript" : prompts[status];
}
