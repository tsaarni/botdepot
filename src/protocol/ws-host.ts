/** `/ws/host` outbound control-channel RPC between `botdepot attach` and the server. */

export interface HostStatResult {
  resolvedPath: string;
  displayPath: string;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  mtimeMs: number;
}

/** The commit a file was read at by `git.show`. */
export interface HostRevision {
  /** The revision as asked for, such as `main`, `HEAD~3`, or a SHA. */
  rev: string;
  /** Full SHA of the commit `rev` names. */
  commit: string;
  /** Abbreviated SHA, as `git rev-parse --short` prints it. */
  shortCommit: string;
  /** Local and remote-tracking branches whose tip is this commit; empty when none is. */
  branches: string[];
}

interface HostReadMeta {
  resolvedPath: string;
  displayPath: string;
  size: number;
  /** Modification time; 0 for a file read at a commit. */
  mtimeMs: number;
  /** Set when the file was read at a commit (`git.show`) instead of from disk. */
  revision?: HostRevision;
}

export interface HostReadResult extends HostReadMeta {
  /** Raw file bytes (sent as a binary WebSocket frame over `/ws/host`). */
  data: Uint8Array;
}

/**
 * Binary frame envelope for `fs.read` and `git.show` responses over `/ws/host`:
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

export interface HostWriteResult {
  resolvedPath: string;
  displayPath: string;
  size: number;
}

/**
 * A request from the server; `fs.write` creates parent directories and overwrites the file.
 * `git.show` reads `path` as it is at the commit `rev` from the git repository holding `path`;
 * `git.revision` resolves `rev` there, or the merge base of `rev` and `mergeWith`.
 */
export type HostRpcRequest = { id: number } & (
  | { method: "fs.stat" | "fs.readdir"; params: { path: string } }
  | { method: "fs.read"; params: { path: string; maxBytes?: number } }
  | { method: "fs.write"; params: { path: string /** File bytes in base64. */; data: string } }
  | { method: "git.show"; params: { path: string; rev: string; maxBytes?: number } }
  | { method: "git.revision"; params: { path: string; rev: string; mergeWith?: string } }
);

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
