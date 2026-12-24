/** Server-side `SessionFileProvider` backed by `/ws/host` RPC. */
import type { RawData, WebSocket } from "ws";
import type {
  HostReaddirResult,
  HostReadResult,
  HostRemoveResult,
  HostRevision,
  HostRpcRequest,
  HostRpcResponse,
  HostStatResult,
  HostWriteResult,
} from "../../protocol/ws-host.ts";
import {
  decodeHostRpcResponse,
  HostFsError,
  MAX_HOST_FILE_BYTES,
  tooLarge,
} from "../../shared/host-fs.ts";

/** `Omit` applied to each member of a union, so the members stay distinct. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw);
}

export interface SessionFileProvider {
  stat(filePath: string): Promise<HostStatResult>;
  read(filePath: string, maxBytes?: number): Promise<HostReadResult>;
  /**
   * Read a file as it is at the git commit `rev`, with `revision` set on the result. Fails when
   * the path is not in a repository, the commit is not fetched, or the path is not in it.
   */
  readAt(filePath: string, rev: string, maxBytes?: number): Promise<HostReadResult>;
  /**
   * The commit `rev` names in the repository holding `filePath`, or the merge base of `rev` and
   * `mergeWith`; fails as `readAt` does, or when the two share no commit.
   */
  revision(filePath: string, rev: string, mergeWith?: string): Promise<HostRevision>;
  readdir(dirPath: string): Promise<HostReaddirResult>;
  /** Write a file, creating parent directories; at most `MAX_HOST_FILE_BYTES`. */
  write(filePath: string, data: Uint8Array): Promise<HostWriteResult>;
  /**
   * Delete the regular file `file`, a relative path below the directory `root`, and the
   * directories between them that are then empty. Fails with `BAD_REQUEST` when the path leaves
   * the root or passes a symbolic link.
   */
  remove(root: string, file: string): Promise<HostRemoveResult>;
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
    return this.call<HostStatResult>({ method: "fs.stat", params: { path: filePath } });
  }

  read(filePath: string, maxBytes = MAX_HOST_FILE_BYTES): Promise<HostReadResult> {
    return this.call<HostReadResult>({ method: "fs.read", params: { path: filePath, maxBytes } });
  }

  readAt(filePath: string, rev: string, maxBytes = MAX_HOST_FILE_BYTES): Promise<HostReadResult> {
    return this.call<HostReadResult>({
      method: "git.show",
      params: { path: filePath, rev, maxBytes },
    });
  }

  revision(filePath: string, rev: string, mergeWith?: string): Promise<HostRevision> {
    return this.call<HostRevision>({
      method: "git.revision",
      params: { path: filePath, rev, ...(mergeWith !== undefined ? { mergeWith } : {}) },
    });
  }

  readdir(dirPath: string): Promise<HostReaddirResult> {
    return this.call<HostReaddirResult>({ method: "fs.readdir", params: { path: dirPath } });
  }

  write(filePath: string, data: Uint8Array): Promise<HostWriteResult> {
    if (data.byteLength > MAX_HOST_FILE_BYTES) return Promise.reject(tooLarge(data.byteLength));
    return this.call<HostWriteResult>({
      method: "fs.write",
      params: { path: filePath, data: Buffer.from(data).toString("base64") },
    });
  }

  remove(root: string, file: string): Promise<HostRemoveResult> {
    return this.call<HostRemoveResult>({ method: "fs.remove", params: { root, path: file } });
  }

  private call<T>(request: DistributiveOmit<HostRpcRequest, "id">): Promise<T> {
    const { method } = request;
    if (!this.isOpen) {
      return Promise.reject(new HostFsError("HOST_DISCONNECTED", "Host channel is not open"));
    }
    const id = this.nextId++;
    const req = { id, ...request } as HostRpcRequest;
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
