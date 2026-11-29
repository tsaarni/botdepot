/** Swappable, seq/ack-buffered WebSocket transport with ping/pong heartbeats for `/ws/agent`. */
import type { WebSocket } from "ws";
import type { AgentStreamFrame } from "../protocol/ws-agent.ts";
import type { AgentTransport, AgentTransportCallbacks } from "./agent-transport.ts";

const MAX_BUFFER_FRAMES = 1024;
const HEARTBEAT_INTERVAL_MS = 15_000;

export interface ResumableTransportCallbacks extends AgentTransportCallbacks {
  onDisconnected?: () => void;
  onResumed?: () => void;
}

export class ResumableAgentTransport implements AgentTransport {
  private ws: WebSocket | null = null;
  private readonly resumable: boolean;
  private readonly callbacks: ResumableTransportCallbacks;
  private outBuffer: Array<{ seq: number; data: string }> = [];
  private nextSendSeq = 1;
  private lastReceivedSeq = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private alive = true;
  private closed = false;

  constructor(ws: WebSocket, resumable: boolean, callbacks: ResumableTransportCallbacks = {}) {
    this.resumable = resumable;
    this.callbacks = callbacks;
    this.bindSocket(ws);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get isResumable(): boolean {
    return this.resumable && !this.closed;
  }

  get receivedSeq(): number {
    return this.lastReceivedSeq;
  }

  setCallbacks(callbacks: Partial<ResumableTransportCallbacks>): void {
    Object.assign(this.callbacks, callbacks);
  }

  send(text: string): void {
    if (this.closed) {
      throw new Error("Agent transport is closed");
    }
    if (!this.resumable) {
      if (!this.ws || this.ws.readyState !== this.ws.OPEN) {
        throw new Error("Agent WebSocket is not open");
      }
      this.ws.send(text);
      return;
    }

    const seq = this.nextSendSeq++;
    this.outBuffer.push({ seq, data: text });
    if (this.outBuffer.length > MAX_BUFFER_FRAMES) {
      this.outBuffer.splice(0, this.outBuffer.length - MAX_BUFFER_FRAMES);
    }
    if (this.ws && this.ws.readyState === this.ws.OPEN) {
      this.ws.send(JSON.stringify({ type: "data", seq, data: text } satisfies AgentStreamFrame));
    }
  }

  /** Swap in a reconnected WebSocket, replay unacknowledged frames, and return server's `lastReceivedSeq`. */
  resume(newWs: WebSocket, clientLastReceivedSeq: number): number {
    if (this.closed) {
      throw new Error("Cannot resume a closed transport");
    }
    const prev = this.ws;
    this.ws = null;
    this.stopHeartbeat();
    if (prev && prev.readyState !== prev.CLOSED) {
      prev.terminate();
    }

    this.pruneAcked(clientLastReceivedSeq);
    this.bindSocket(newWs);

    for (const entry of this.outBuffer) {
      if (newWs.readyState === newWs.OPEN) {
        newWs.send(
          JSON.stringify({
            type: "data",
            seq: entry.seq,
            data: entry.data,
          } satisfies AgentStreamFrame),
        );
      }
    }

    this.callbacks.onResumed?.();
    return this.lastReceivedSeq;
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    if (ws && (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING)) {
      ws.close(code, reason);
    }
    this.callbacks.onClosed?.();
  }

  private bindSocket(ws: WebSocket): void {
    this.ws = ws;
    this.alive = true;

    ws.on("pong", () => {
      this.alive = true;
    });

    ws.on("message", (raw) => {
      this.alive = true;
      const text = typeof raw === "string" ? raw : (raw as Buffer).toString("utf8");
      if (!this.resumable) {
        this.callbacks.onData?.(text);
        return;
      }

      let frame: AgentStreamFrame;
      try {
        frame = JSON.parse(text) as AgentStreamFrame;
      } catch {
        return;
      }
      if (frame.type === "ack" && typeof frame.seq === "number") {
        this.pruneAcked(frame.seq);
        return;
      }
      if (
        frame.type === "data" &&
        typeof frame.seq === "number" &&
        typeof frame.data === "string"
      ) {
        if (frame.seq <= this.lastReceivedSeq) return;
        this.lastReceivedSeq = frame.seq;
        if (this.ws === ws && ws.readyState === ws.OPEN) {
          ws.send(
            JSON.stringify({ type: "ack", seq: this.lastReceivedSeq } satisfies AgentStreamFrame),
          );
        }
        this.callbacks.onData?.(frame.data);
      }
    });

    ws.on("close", (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      if (this.closed) return;

      if (!this.resumable || code === 1000) {
        this.closed = true;
        this.callbacks.onClosed?.();
      } else {
        this.callbacks.onDisconnected?.();
      }
    });

    ws.on("error", () => {
      // Close handler will transition to disconnected or closed.
    });

    if (this.resumable) {
      this.startHeartbeat(ws);
    }
  }

  private pruneAcked(seq: number): void {
    if (this.outBuffer.length === 0) return;
    let keepFrom = 0;
    while (keepFrom < this.outBuffer.length && this.outBuffer[keepFrom].seq <= seq) {
      keepFrom += 1;
    }
    if (keepFrom > 0) {
      this.outBuffer.splice(0, keepFrom);
    }
  }

  private startHeartbeat(ws: WebSocket): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== ws.OPEN) {
        this.stopHeartbeat();
        return;
      }
      if (!this.alive) {
        ws.terminate();
        return;
      }
      this.alive = false;
      ws.ping();
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
