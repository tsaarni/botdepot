/** The byte stream between the server and one ACP agent, however the agent runs. */

export interface AgentTransportCallbacks {
  /** A chunk of the agent's stdout. */
  onData?: (text: string) => void;
  /** The stream ended for good: the agent exited or its relay closed. */
  onClosed?: () => void;
}

/**
 * Carries ACP NDJSON to and from an agent: `ResumableAgentTransport` for an agent that
 * `botdepot attach` relays over `/ws/agent`, `ProcessAgentTransport` for an agent the server runs.
 */
export interface AgentTransport {
  send(text: string): void;
  close(): void;
  setCallbacks(callbacks: AgentTransportCallbacks): void;
}
