/** Server-side `SessionFileProvider` backed by `/ws/host` RPC. */
import type { RawData, WebSocket } from "ws";
import type {
  HostReaddirResult,
  HostReadResult,
  HostRpcMethod,
  HostRpcRequest,
  HostRpcResponse,
  HostStatResult,
} from "../protocol/ws-host.ts";
import { DEFAULT_MAX_READ_BYTES, decodeHostRpcResponse, HostFsError } from "../shared/host-fs.ts";

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw);
}

export interface SessionFileProvider {
  stat(filePath: string): Promise<HostStatResult>;
  read(filePath: string, maxBytes?: number): Promise<HostReadResult>;
  readdir(dirPath: string): Promise<HostReaddirResult>;
}

const RPC_TIMEOUT_MS = 10_000;

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Dispatches RPC requests down an outbound `/ws/host` WebSocket opened by `botdepot attach`. */
export class HostRpcClient implements SessionFileProvider {
  private readonly ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();

  constructor(ws: WebSocket, onClose?: () => void) {
    this.ws = ws;
    ws.on("message", (raw, isBinary) => {
      let msg: HostRpcResponse;
      try {
        msg = decodeHostRpcResponse(rawDataToBuffer(raw), isBinary);
      } catch {
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new HostFsError(msg.error.code, msg.error.message, msg.error.size));
      } else {
        entry.resolve(msg.result);
      }
    });

    const failAll = (reason: string) => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new HostFsError("HOST_DISCONNECTED", reason));
      }
      this.pending.clear();
      onClose?.();
    };

    ws.once("close", () => failAll("Host channel closed"));
    ws.once("error", () => failAll("Host channel error"));
  }

  get isOpen(): boolean {
    return this.ws.readyState === this.ws.OPEN;
  }

  close(): void {
    if (this.ws.readyState === this.ws.OPEN || this.ws.readyState === this.ws.CONNECTING) {
      this.ws.close();
    }
  }

  stat(filePath: string): Promise<HostStatResult> {
    return this.call<HostStatResult>("fs.stat", { path: filePath });
  }

  read(filePath: string, maxBytes = DEFAULT_MAX_READ_BYTES): Promise<HostReadResult> {
    return this.call<HostReadResult>("fs.read", { path: filePath, maxBytes });
  }

  readdir(dirPath: string): Promise<HostReaddirResult> {
    return this.call<HostReaddirResult>("fs.readdir", { path: dirPath });
  }

  private call<T>(method: HostRpcMethod, params: HostRpcRequest["params"]): Promise<T> {
    if (!this.isOpen) {
      return Promise.reject(new HostFsError("HOST_DISCONNECTED", "Host channel is not open"));
    }
    const id = this.nextId++;
    const req: HostRpcRequest = { id, method, params };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HostFsError("HOST_TIMEOUT", `Host RPC timed out (${method})`));
      }, RPC_TIMEOUT_MS);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.ws.send(JSON.stringify(req), (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new HostFsError("HOST_SEND_ERROR", err.message));
        }
      });
    });
  }
}
