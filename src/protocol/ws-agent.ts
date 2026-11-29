/** `/ws/agent` WebSocket handshake and resumable stream frames between `botdepot attach` and the server. */

export type ClientOs = "linux" | "macos";

export interface AttachRequest {
  type: "attach";
  hostId: string;
  hostname: string;
  os: ClientOs;
  /** The attaching user's home directory, so the web UI can show paths under it as `~`. */
  homeDir: string;
  cwd: string;
  pid: number;
  title?: string;
  resumable?: boolean;
  hostCommand: string;
  hostArgs: string[];
  agentCommand: string;
  agentArgs: string[];
  /**
   * Continue an ended session instead of starting a new one: the one with `sessionId`, or else the
   * newest ended session on this host in the same `cwd` with the same agent command.
   */
  continue?: { sessionId?: string };
}

export interface AttachedResponse {
  type: "attached";
  sessionId: string;
  url: string;
}

export interface ReadyNotification {
  type: "ready";
}

export interface ResumeRequest {
  type: "resume";
  sessionId: string;
  lastReceivedSeq: number;
}

export interface ResumedResponse {
  type: "resumed";
  sessionId: string;
  lastReceivedSeq: number;
}

export interface AgentDataFrame {
  type: "data";
  seq: number;
  data: string;
}

export interface AgentAckFrame {
  type: "ack";
  seq: number;
}

export type AgentStreamFrame = AgentDataFrame | AgentAckFrame;
