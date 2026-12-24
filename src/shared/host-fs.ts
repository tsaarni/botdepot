/**
 * Zero-dependency host filesystem helpers for `/ws/host` RPC served by `botdepot attach`: files on
 * disk, and files as they are at a git commit.
 */
import { execFile } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  HostDirEntry,
  HostReaddirResult,
  HostReadResult,
  HostRemoveResult,
  HostRevision,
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

function formatDisplayPath(resolvedPath: string, cwd: string, home = os.homedir()): string {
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
  if (code === "ENOENT") return new HostFsError(code, `${targetPath} does not exist`);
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

/**
 * Delete the file `file` below the directory `rawRoot`, then the directories between them that are
 * empty. Refuses with `BAD_REQUEST` a path that is absolute or has `..`, one with a symbolic link
 * below the root, and anything but a regular file.
 */
export function hostRemove(rawRoot: string, file: string, cwd: string): HostRemoveResult {
  const { resolvedPath: root } = resolveHostPath(rawRoot, cwd);
  const refuse = (reason: string) => new HostFsError("BAD_REQUEST", `${file} ${reason}`);
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes(".."))
    throw refuse("is not a path inside the folder");
  try {
    const realRoot = realpathSync(root);
    const target = path.join(realRoot, file);
    const dir = path.dirname(target);
    // Also a link that stays inside: the file it leads to has another path, which may be in use.
    if (realpathSync(dir) !== dir) throw refuse("is behind a symbolic link");
    if (!lstatSync(target).isFile()) throw refuse("is not a regular file");
    unlinkSync(target);
    removeEmptyDirectories(dir, realRoot);
    return { resolvedPath: target, displayPath: formatDisplayPath(target, cwd) };
  } catch (err) {
    throw wrapFsError(err, path.join(root, file));
  }
}

/** Remove `dir` and its parents below `root`, up to the first that holds something. */
function removeEmptyDirectories(dir: string, root: string): void {
  try {
    for (let at = dir; at !== root; at = path.dirname(at)) rmdirSync(at);
  } catch {
    // Not empty, or not ours to remove: the file is gone either way.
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

/** Longest revision `git.show` accepts. */
const MAX_REV_LENGTH = 256;
const GIT_TIMEOUT_MS = 5_000;

/**
 * Whether `rev` is safe to hand to git as a revision: not empty, no leading `-` (which git would
 * read as an option), no whitespace or control characters, and no `:` or `..`, which would make
 * it a path or a range.
 */
export function isSafeRevision(rev: string): boolean {
  return (
    rev.length > 0 &&
    rev.length <= MAX_REV_LENGTH &&
    !rev.startsWith("-") &&
    !rev.includes(":") &&
    !rev.includes("..") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it rejects
    !/[\s\u0000-\u001f\u007f]/.test(rev)
  );
}

/** Run git without a shell in `cwd`; resolves to stdout, rejects with git's first stderr line. */
function git(cwd: string, args: string[], maxBuffer = 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      {
        encoding: "buffer",
        maxBuffer,
        timeout: GIT_TIMEOUT_MS,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout);
          return;
        }
        const nodeErr = err as NodeJS.ErrnoException & { killed?: boolean };
        if (nodeErr.code === "ENOENT") {
          reject(new HostFsError("GIT_NOT_FOUND", "git is not installed on this host"));
          return;
        }
        const message = stderr.toString("utf8").trim().split("\n")[0] || err.message;
        reject(new HostFsError(nodeErr.killed ? "GIT_TIMEOUT" : "GIT_ERROR", message));
      },
    );
  });
}

async function gitText(cwd: string, args: string[]): Promise<string> {
  return (await git(cwd, args)).toString("utf8").trim();
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** The closest directory at or above `target` that exists; a file may exist only in history. */
function existingDir(target: string): string {
  let dir = path.dirname(target);
  // A directory at the commit may be a file on disk now; git needs a directory to run in.
  while (!isDirectory(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
}

/** The repository holding a path: its top directory and the path relative to it, with `/`. */
async function repositoryOf(
  resolvedPath: string,
  displayPath: string,
): Promise<{ top: string; rel: string }> {
  const dir = existingDir(resolvedPath);
  let top: string;
  try {
    top = await gitText(dir, ["rev-parse", "--show-toplevel"]);
  } catch (err) {
    if (err instanceof HostFsError && err.code === "GIT_NOT_FOUND") throw err;
    throw new HostFsError("NOT_IN_REPO", `${displayPath} is not in a git repository`);
  }
  // git names the top by its real path, so compare it with the real path of the file's directory.
  const rel = path.relative(
    realpathSync(top),
    path.join(realpathSync(dir), path.relative(dir, resolvedPath)),
  );
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new HostFsError("NOT_IN_REPO", `${displayPath} is not in the repository at ${top}`);
  }
  return { top, rel: rel.split(path.sep).join("/") };
}

/** The full SHA of the commit `rev` names in the repository at `top`. */
async function commitOf(top: string, rev: string): Promise<string> {
  if (!isSafeRevision(rev)) throw new HostFsError("BAD_REVISION", `Not a revision: ${rev}`);
  try {
    return await gitText(top, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`]);
  } catch {
    throw new HostFsError(
      "REV_NOT_FOUND",
      `Revision ${rev} is not in the repository at ${tildePath(top, os.homedir())}; fetch it first`,
    );
  }
}

/** `commit` described for display: short SHA and the branches pointing at it. */
async function describeCommit(
  { top, rel }: { top: string; rel: string },
  rev: string,
  commit: string,
): Promise<HostRevision> {
  const [shortCommit, refs] = await Promise.all([
    gitText(top, ["rev-parse", "--short", commit]),
    gitText(top, [
      "for-each-ref",
      `--points-at=${commit}`,
      "--format=%(refname:short)",
      "refs/heads",
      "refs/remotes",
    ]),
  ]);
  return {
    rev,
    commit,
    shortCommit,
    branches: refs ? refs.split("\n").filter((ref) => !ref.endsWith("/HEAD")) : [],
    repository: top,
    repositoryPath: rel,
  };
}

/**
 * The commit `rev` names in the repository holding `rawPath`, or, with `mergeWith`, the merge base
 * of the two: the newest commit both branches share, which a pull request's diff starts from.
 * Throws a `HostFsError`: `BAD_REVISION`, `NOT_IN_REPO`, `REV_NOT_FOUND`, or
 * `MERGE_BASE_NOT_FOUND` when the two share no commit here (such as in a shallow clone).
 */
export async function hostGitRevision(
  rawPath: string,
  rev: string,
  cwd: string,
  mergeWith?: string,
): Promise<HostRevision> {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  const place = await repositoryOf(resolvedPath, displayPath);
  const { top } = place;
  const commit = await commitOf(top, rev);
  if (mergeWith === undefined) return describeCommit(place, rev, commit);
  const other = await commitOf(top, mergeWith);
  let base: string;
  try {
    base = await gitText(top, ["merge-base", commit, other]);
  } catch {
    throw new HostFsError(
      "MERGE_BASE_NOT_FOUND",
      `${rev} and ${mergeWith} share no commit here; fetch more history (the clone may be shallow)`,
    );
  }
  return describeCommit(place, rev, base);
}

/**
 * Read a file as it is at the commit `rev`, from the git repository that holds its path (a
 * submodule's own repository for a file in one). The file need not exist on disk. Reads the
 * stored bytes with `git cat-file`, so no filters, `textconv`, or external drivers run. Throws a
 * `HostFsError`: `BAD_REVISION` for an unsafe `rev`, `NOT_IN_REPO`, `REV_NOT_FOUND` when the
 * commit is not in the repository (not fetched), `ENOENT` when the path is not in that commit,
 * `EISDIR`, or `FILE_TOO_LARGE` past `maxBytes`.
 */
export async function hostGitShow(
  rawPath: string,
  rev: string,
  cwd: string,
  maxBytes = MAX_HOST_FILE_BYTES,
): Promise<HostReadResult> {
  const { resolvedPath, displayPath } = resolveHostPath(rawPath, cwd);
  const { top, rel } = await repositoryOf(resolvedPath, displayPath);
  const commit = await commitOf(top, rev);
  const object = `${commit}:${rel}`;
  let type: string;
  try {
    type = await gitText(top, ["cat-file", "-t", object]);
  } catch {
    throw new HostFsError("ENOENT", `${displayPath} does not exist at ${commit.slice(0, 12)}`);
  }
  if (type !== "blob") throw new HostFsError("EISDIR", `${displayPath} is a directory`);
  const size = Number(await gitText(top, ["cat-file", "-s", object]));
  if (size > maxBytes) {
    throw new HostFsError(
      "FILE_TOO_LARGE",
      `File exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit (${size} bytes)`,
      size,
    );
  }
  const [data, revision] = await Promise.all([
    git(top, ["cat-file", "blob", object], size + 1),
    describeCommit({ top, rel }, rev, commit),
  ]);
  return { resolvedPath, displayPath, size, mtimeMs: 0, revision, data };
}

/** Answer one `/ws/host` request; failures come back as the response's `error`. */
export async function handleHostRpc(req: HostRpcRequest, cwd: string): Promise<HostRpcResponse> {
  try {
    switch (req.method) {
      case "git.revision": {
        const { path: filePath, rev, mergeWith } = req.params;
        if (typeof rev !== "string" || (mergeWith !== undefined && typeof mergeWith !== "string"))
          throw new HostFsError("BAD_REQUEST", "git.revision needs rev");
        return { id: req.id, result: await hostGitRevision(filePath, rev, cwd, mergeWith) };
      }
      case "git.show": {
        const { path: filePath, rev, maxBytes } = req.params;
        if (typeof rev !== "string") throw new HostFsError("BAD_REQUEST", "git.show needs rev");
        return {
          id: req.id,
          result: await hostGitShow(filePath, rev, cwd, maxBytes ?? MAX_HOST_FILE_BYTES),
        };
      }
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
      case "fs.remove": {
        const { root, path: file } = req.params;
        if (typeof root !== "string" || !root.trim() || typeof file !== "string")
          throw new HostFsError("BAD_REQUEST", "fs.remove needs root and path");
        return { id: req.id, result: hostRemove(root, file, cwd) };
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
 * - `fs.read` or `git.show` success -> binary frame `[4-byte uint32 BE headerLen][UTF-8 JSON header][raw bytes]`
 * - all other responses -> JSON text frame
 */
export function encodeHostRpcResponse(res: HostRpcResponse): string | Uint8Array {
  if (!res.error && isHostReadResult(res.result)) {
    const { data, ...meta } = res.result;
    const header: HostRpcBinaryHeader = { id: res.id, result: meta };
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
