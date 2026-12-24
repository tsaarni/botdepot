/**
 * The WebSocket to an agent that `botdepot attach` relays over `/ws/agent`. After a dropped
 * connection it continues on a new socket and resends what the other side did not receive.
 */
import type { WebSocket } from "ws";
import { HEARTBEAT_INTERVAL_MS, SeqChannel } from "../../protocol/ws-agent.ts";
import type { AgentTransport, AgentTransportCallbacks } from "./agent-transport.ts";

interface ResumableTransportCallbacks extends AgentTransportCallbacks {
  onDisconnected?: () => void;
  onResumed?: () => void;
}

export class ResumableAgentTransport implements AgentTransport {
  private ws: WebSocket | null = null;
  private readonly resumable: boolean;
  private readonly callbacks: ResumableTransportCallbacks;
  private readonly stream = new SeqChannel();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private alive = true;
  private closed = false;

  constructor(ws: WebSocket, resumable: boolean, callbacks: ResumableTransportCallbacks = {}) {
    this.resumable = resumable;
    this.callbacks = callbacks;
    this.bindSocket(ws);
  }

  get isResumable(): boolean {
    return this.resumable && !this.closed;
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

    const frame = this.stream.push(text);
    if (this.ws && this.ws.readyState === this.ws.OPEN) this.ws.send(frame);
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

    this.bindSocket(newWs);
    for (const frame of this.stream.replay(clientLastReceivedSeq)) {
      if (newWs.readyState === newWs.OPEN) newWs.send(frame);
    }

    this.callbacks.onResumed?.();
    return this.stream.lastReceived;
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

      const received = this.stream.receive(text);
      if (!received) return;
      if (this.ws === ws && ws.readyState === ws.OPEN) ws.send(received.ack);
      this.callbacks.onData?.(received.data);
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
