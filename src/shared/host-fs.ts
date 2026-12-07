/** Zero-dependency host filesystem helpers for `/ws/host` RPC served by `botdepot attach`. */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  HostDirEntry,
  HostReaddirResult,
  HostReadResult,
  HostRpcBinaryHeader,
  HostRpcError,
  HostRpcRequest,
  HostRpcResponse,
  HostStatResult,
  HostWriteResult,
} from "../protocol/ws-host.ts";

export const MAX_HOST_FILE_BYTES = 10 * 1024 * 1024;

/** Expand `file://`, `~/`, and relative paths against `cwd` and `home` (this host's by default). */
export function resolveHostPath(
  rawPath: string,
  cwd: string,
  home = os.homedir(),
): { resolvedPath: string; displayPath: string } {
  let target = rawPath.trim();
  if (target.startsWith("file://")) {
    try {
      target = fileURLToPath(target);
    } catch {
      target = decodeURIComponent(target.slice("file://".length));
    }
  }
  if (target === "~") {
    target = home;
  } else if (target.startsWith("~/")) {
    target = path.join(home, target.slice(2));
  }
  const resolvedPath = path.resolve(cwd, target);
  const displayPath = formatDisplayPath(resolvedPath, cwd, home);
  return { resolvedPath, displayPath };
}

export function formatDisplayPath(resolvedPath: string, cwd: string, home = os.homedir()): string {
  const normalizedCwd = path.resolve(cwd);
  const rel = path.relative(normalizedCwd, resolvedPath);
  if (rel === "") return ".";
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel;
  }
  return tildePath(resolvedPath, home);
}

/** An absolute path with the home directory shown as `~`, such as `~/hobby/web-agent`. */
export function tildePath(absolutePath: string, home: string | undefined): string {
  if (!home) return absolutePath;
  const relHome = path.relative(home, absolutePath);
  if (relHome === "") return "~";
  if (!relHome.startsWith("..") && !path.isAbsolute(relHome)) {
    return `~/${relHome}`;
  }
  return absolutePath;
}

export class HostFsError extends Error {
  readonly code: string;
  readonly size?: number;

  constructor(code: string, message: string, size?: number) {
    super(message);
    this.code = code;
    this.size = size;
  }
}

function wrapFsError(err: unknown, targetPath: string): HostFsError {
  if (err instanceof HostFsError) return err;
  const nodeErr = err as NodeJS.ErrnoException;
  const code = nodeErr?.code ?? "FS_ERROR";
  const message = nodeErr?.message ?? `Filesystem error accessing ${targetPath}`;
  return new HostFsError(code, message);
}

export function hostStat(rawPath: string, cwd: string): HostStatResult {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  try {
    const st = statSync(resolvedPath);
    return {
      resolvedPath,
      displayPath,
      isDirectory: st.isDirectory(),
      isFile: st.isFile(),
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch (err) {
    throw wrapFsError(err, resolvedPath);
  }
}

export function hostRead(
  rawPath: string,
  cwd: string,
  maxBytes = MAX_HOST_FILE_BYTES,
): HostReadResult {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  try {
    const st = statSync(resolvedPath);
    if (st.isDirectory()) {
      throw new HostFsError("EISDIR", `${displayPath} is a directory`);
    }
    if (st.size > maxBytes) {
      throw new HostFsError(
        "FILE_TOO_LARGE",
        `File exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit (${st.size} bytes)`,
        st.size,
      );
    }
    const buf = readFileSync(resolvedPath);
    return {
      resolvedPath,
      displayPath,
      size: st.size,
      mtimeMs: st.mtimeMs,
      data: buf,
    };
  } catch (err) {
    throw wrapFsError(err, resolvedPath);
  }
}

/** Write `data` to a file, creating its parent directories and replacing any file there. */
export function hostWrite(rawPath: string, cwd: string, data: Uint8Array): HostWriteResult {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  if (data.byteLength > MAX_HOST_FILE_BYTES) throw tooLarge(data.byteLength);
  try {
    mkdirSync(path.dirname(resolvedPath), { recursive: true });
    writeFileSync(resolvedPath, data);
    return { resolvedPath, displayPath, size: data.byteLength };
  } catch (err) {
    throw wrapFsError(err, resolvedPath);
  }
}

/** The error for a file over `MAX_HOST_FILE_BYTES`. */
export function tooLarge(size: number): HostFsError {
  return new HostFsError(
    "FILE_TOO_LARGE",
    `File exceeds ${Math.round(MAX_HOST_FILE_BYTES / (1024 * 1024))} MB limit (${size} bytes)`,
    size,
  );
}

export function hostReaddir(rawPath: string, cwd: string): HostReaddirResult {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  try {
    const dirents = readdirSync(resolvedPath, { withFileTypes: true });
    const entries: HostDirEntry[] = [];
    for (const d of dirents) {
      const fullPath = path.join(resolvedPath, d.name);
      let isDirectory = d.isDirectory();
      let size = 0;
      try {
        const st = statSync(fullPath);
        isDirectory = st.isDirectory();
        size = st.size;
      } catch {
        // Broken symlink or unreadable entry; keep dirent fallback.
      }
      entries.push({
        name: d.name,
        path: fullPath,
        isDirectory,
        size,
      });
    }
    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return { resolvedPath, displayPath, entries };
  } catch (err) {
    throw wrapFsError(err, resolvedPath);
  }
}

export function handleHostRpc(req: HostRpcRequest, cwd: string): HostRpcResponse {
  try {
    switch (req.method) {
      case "fs.stat":
        return { id: req.id, result: hostStat(req.params.path, cwd) };
      case "fs.read":
        return {
          id: req.id,
          result: hostRead(req.params.path, cwd, req.params.maxBytes ?? MAX_HOST_FILE_BYTES),
        };
      case "fs.readdir":
        return { id: req.id, result: hostReaddir(req.params.path, cwd) };
      case "fs.write": {
        const { data } = req.params;
        if (typeof data !== "string") throw new HostFsError("BAD_REQUEST", "fs.write needs data");
        if (data.length > Math.ceil(MAX_HOST_FILE_BYTES / 3) * 4)
          throw tooLarge(Math.floor((data.length * 3) / 4));
        return {
          id: req.id,
          result: hostWrite(req.params.path, cwd, Buffer.from(data, "base64")),
        };
      }
      default: {
        const unknown = req as { id: number; method: unknown };
        const error: HostRpcError = {
          code: "METHOD_NOT_FOUND",
          message: `Unknown host RPC method: ${String(unknown.method)}`,
        };
        return { id: unknown.id, error };
      }
    }
  } catch (err) {
    const wrapped = wrapFsError(err, req.params?.path ?? "");
    return {
      id: req.id,
      error: {
        code: wrapped.code,
        message: wrapped.message,
        ...(wrapped.size !== undefined ? { size: wrapped.size } : {}),
      },
    };
  }
}

function isHostReadResult(value: unknown): value is HostReadResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "data" in value &&
    (value as { data: unknown }).data instanceof Uint8Array
  );
}

/**
 * Encode a `HostRpcResponse` for `/ws/host`:
 * - `fs.read` success -> binary frame `[4-byte uint32 BE headerLen][UTF-8 JSON header][raw bytes]`
 * - all other responses -> JSON text frame
 */
export function encodeHostRpcResponse(res: HostRpcResponse): string | Uint8Array {
  if (!res.error && isHostReadResult(res.result)) {
    const { data, resolvedPath, displayPath, size, mtimeMs } = res.result;
    const header: HostRpcBinaryHeader = {
      id: res.id,
      result: { resolvedPath, displayPath, size, mtimeMs },
    };
    const headerBuf = Buffer.from(JSON.stringify(header), "utf8");
    const frame = Buffer.allocUnsafe(4 + headerBuf.byteLength + data.byteLength);
    frame.writeUInt32BE(headerBuf.byteLength, 0);
    headerBuf.copy(frame, 4);
    frame.set(data, 4 + headerBuf.byteLength);
    return frame;
  }
  return JSON.stringify(res);
}

/** Decode a `/ws/host` text or binary WebSocket frame back into a `HostRpcResponse`. */
export function decodeHostRpcResponse(raw: Buffer, isBinary: boolean): HostRpcResponse {
  if (!isBinary) {
    return JSON.parse(raw.toString("utf8")) as HostRpcResponse;
  }
  if (raw.byteLength < 4) {
    throw new Error("Truncated binary host RPC frame");
  }
  const headerLen = raw.readUInt32BE(0);
  if (4 + headerLen > raw.byteLength) {
    throw new Error("Invalid binary host RPC header length");
  }
  const header = JSON.parse(raw.subarray(4, 4 + headerLen).toString("utf8")) as HostRpcBinaryHeader;
  const data = raw.subarray(4 + headerLen);
  const result: HostReadResult = {
    ...header.result,
    data,
  };
  return { id: header.id, result };
}
