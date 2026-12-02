/** `sessionPrompt`, the composer's status line: the session state as the dock hint and prompt placeholder say it. */
import type { SessionStatus } from "../protocol/ws-ui.ts";

/** What the closed dock's hint and the open composer's empty prompt say for a session status. */
export interface SessionPrompt {
  hint: string;
  placeholder: string;
}

const prompts: Record<SessionStatus, SessionPrompt> = {
  idle: { hint: "Message the agent…", placeholder: "Message the agent…" },
  connecting: { hint: "Connecting to agent…", placeholder: "Connecting to agent…" },
  running: {
    hint: "Agent is working · queue a follow-up…",
    placeholder: "Agent is working · queue a follow-up…",
  },
  waiting_permission: {
    hint: "Waiting for your permission · queue a follow-up…",
    placeholder: "Waiting for your permission · queue a follow-up…",
  },
  waiting_input: {
    hint: "Waiting for your input · queue a follow-up…",
    placeholder: "Waiting for your input · queue a follow-up…",
  },
  disconnected: {
    hint: "Reconnecting to agent · queue a follow-up…",
    placeholder: "Reconnecting to agent · queue a follow-up…",
  },
  ended: {
    hint: "Session ended · open to continue it",
    placeholder: "Session ended (read-only transcript)",
  },
  error: {
    hint: "Session failed · open to continue it",
    placeholder: "Session failed (read-only transcript)",
  },
};

/** A copy that no agent has been attached to yet, which reads as waiting, not as ended. */
const awaitingAgent: SessionPrompt = {
  hint: "No agent attached yet · open to start one",
  placeholder: "No agent attached yet",
};

/** The hint and placeholder text for a session status; `awaiting` marks a copy without an agent. */
export function sessionPrompt(status: SessionStatus, awaiting = false): SessionPrompt {
  return awaiting && status === "ended" ? awaitingAgent : prompts[status];
}
