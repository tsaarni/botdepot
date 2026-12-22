/** `sessionPrompt`, the composer's empty prompt text: the session state in a few words. */

import type { SessionStatus } from "../../../protocol/ws-ui.ts";
import { isStopped } from "../../../shared/session-status.ts";

/** Ended and failed sessions show the continue card instead of the composer. */
const prompts: Record<Exclude<SessionStatus, "ended" | "error">, string> = {
  idle: "Message the agent…",
  connecting: "Connecting to agent…",
  running: "Agent is working · queue a follow-up…",
  waiting_permission: "Waiting for your permission · queue a follow-up…",
  waiting_input: "Waiting for your input · queue a follow-up…",
  disconnected: "Reconnecting to agent · queue a follow-up…",
};

/** The placeholder for a live session's status; an ended one reads as read-only. */
export function sessionPrompt(status: SessionStatus): string {
  return isStopped(status) ? "Read-only transcript" : prompts[status];
}
