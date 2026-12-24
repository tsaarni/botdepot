/** `SessionFileProvider` over the server's own file system, for agents the server launched. */
import type {
  HostReaddirResult,
  HostReadResult,
  HostRemoveResult,
  HostRevision,
  HostStatResult,
  HostWriteResult,
} from "../../protocol/ws-host.ts";
import {
  hostGitRevision,
  hostGitShow,
  hostRead,
  hostReaddir,
  hostRemove,
  hostStat,
  hostWrite,
  MAX_HOST_FILE_BYTES,
} from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "./host-rpc.ts";

/** Resolves paths against the session's `cwd`, as `botdepot attach` does on its host. */
export class LocalFileProvider implements SessionFileProvider {
  private readonly cwd: string;

  constructor(cwd: string) {
    this.cwd = cwd;
  }

  async stat(filePath: string): Promise<HostStatResult> {
    return hostStat(filePath, this.cwd);
  }

  async read(filePath: string, maxBytes = MAX_HOST_FILE_BYTES): Promise<HostReadResult> {
    return hostRead(filePath, this.cwd, maxBytes);
  }

  readAt(filePath: string, rev: string, maxBytes = MAX_HOST_FILE_BYTES): Promise<HostReadResult> {
    return hostGitShow(filePath, rev, this.cwd, maxBytes);
  }

  revision(filePath: string, rev: string, mergeWith?: string): Promise<HostRevision> {
    return hostGitRevision(filePath, rev, this.cwd, mergeWith);
  }

  async readdir(dirPath: string): Promise<HostReaddirResult> {
    return hostReaddir(dirPath, this.cwd);
  }

  async write(filePath: string, data: Uint8Array): Promise<HostWriteResult> {
    return hostWrite(filePath, this.cwd, data);
  }

  async remove(root: string, file: string): Promise<HostRemoveResult> {
    return hostRemove(root, file, this.cwd);
  }
}
