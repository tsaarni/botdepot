/** `/ws/host` outbound control-channel RPC between `botdepot attach` and the server. */

export interface HostStatResult {
  resolvedPath: string;
  displayPath: string;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  mtimeMs: number;
}

export interface HostReadMeta {
  resolvedPath: string;
  displayPath: string;
  size: number;
  mtimeMs: number;
}

export interface HostReadResult extends HostReadMeta {
  /** Raw file bytes (sent as a binary WebSocket frame over `/ws/host`). */
  data: Uint8Array;
}

/**
 * Binary frame envelope for `fs.read` responses over `/ws/host`:
 * `[4-byte uint32 BE headerLen][UTF-8 JSON HostRpcBinaryHeader][raw file bytes]`.
 */
export interface HostRpcBinaryHeader {
  id: number;
  result: HostReadMeta;
}

export interface HostDirEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

export interface HostReaddirResult {
  resolvedPath: string;
  displayPath: string;
  entries: HostDirEntry[];
}

export type HostRpcMethod = "fs.stat" | "fs.read" | "fs.readdir";

export interface HostRpcRequest {
  id: number;
  method: HostRpcMethod;
  params: {
    path: string;
    maxBytes?: number;
  };
}

export interface HostRpcError {
  code: string;
  message: string;
  size?: number;
}

export interface HostRpcResponse {
  id: number;
  result?: unknown;
  error?: HostRpcError;
}
