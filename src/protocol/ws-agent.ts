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
  /**
   * The `botdepot` CLI script the host runs, so the server can start `botdepot mcp` with it. Only
   * this argument is sent, since the rest of the command line may hold the `--auth` token.
   */
  hostCliEntry: string;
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

interface AgentDataFrame {
  type: "data";
  seq: number;
  data: string;
}

interface AgentAckFrame {
  type: "ack";
  seq: number;
}

export type AgentStreamFrame = AgentDataFrame | AgentAckFrame;

/** How often each side of a resumable stream pings the other to detect a dead connection. */
export const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_BUFFER_FRAMES = 1024;

/**
 * One side of a resumable stream: numbers outgoing data and keeps it until the peer acknowledges
 * it, and drops incoming frames it already has. Both `botdepot attach` and the server use it.
 */
export class SeqChannel {
  private buffer: Array<{ seq: number; frame: string }> = [];
  private nextSeq = 1;
  /** The last data frame received, which a resume reports to the peer. */
  lastReceived = 0;

  /** The frame to send for `data`; it is kept for replay until acknowledged (the newest 1024). */
  push(data: string): string {
    const seq = this.nextSeq++;
    const frame = JSON.stringify({ type: "data", seq, data } satisfies AgentStreamFrame);
    this.buffer.push({ seq, frame });
    if (this.buffer.length > MAX_BUFFER_FRAMES) this.buffer.shift();
    return frame;
  }

  /** The unacknowledged frames to send again on a resumed socket, after the peer's `peerSeq`. */
  replay(peerSeq: number): string[] {
    this.acknowledge(peerSeq);
    return this.buffer.map((entry) => entry.frame);
  }

  /**
   * Take in a received frame: new data comes back with the ack frame to send; an ack, a repeat,
   * or anything unreadable gives undefined.
   */
  receive(text: string): { data: string; ack: string } | undefined {
    let frame: AgentStreamFrame;
    try {
      frame = JSON.parse(text) as AgentStreamFrame;
    } catch {
      return undefined;
    }
    if (frame?.type === "ack" && typeof frame.seq === "number") {
      this.acknowledge(frame.seq);
    } else if (
      frame?.type === "data" &&
      typeof frame.seq === "number" &&
      typeof frame.data === "string"
    ) {
      if (frame.seq <= this.lastReceived) return undefined;
      this.lastReceived = frame.seq;
      const ack = JSON.stringify({ type: "ack", seq: frame.seq } satisfies AgentStreamFrame);
      return { data: frame.data, ack };
    }
    return undefined;
  }

  private acknowledge(seq: number): void {
    if (!Number.isFinite(seq)) return;
    const keepFrom = this.buffer.findIndex((entry) => entry.seq > seq);
    this.buffer.splice(0, keepFrom < 0 ? this.buffer.length : keepFrom);
  }
}
