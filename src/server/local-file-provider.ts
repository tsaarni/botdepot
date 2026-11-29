/** `SessionFileProvider` over the server's own file system, for agents the server launched. */
import type { HostReaddirResult, HostReadResult, HostStatResult } from "../protocol/ws-host.ts";
import { DEFAULT_MAX_READ_BYTES, hostRead, hostReaddir, hostStat } from "../shared/host-fs.ts";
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

  async read(filePath: string, maxBytes = DEFAULT_MAX_READ_BYTES): Promise<HostReadResult> {
    return hostRead(filePath, this.cwd, maxBytes);
  }

  async readdir(dirPath: string): Promise<HostReaddirResult> {
    return hostReaddir(dirPath, this.cwd);
  }
}
