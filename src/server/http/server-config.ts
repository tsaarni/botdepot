/** `server.json`, which tells the CLI where the running server is and how to log in to it. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerConfig } from "../../protocol/server-config.ts";
import { configDir, serverConfigPath } from "../../shared/paths.ts";

/** Write the file, readable only by its owner, and return its path. */
export function writeServerConfig(config: ServerConfig): string {
  const dir = configDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = serverConfigPath();
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return file;
}

/** Remove the file unless another server has replaced it since. */
export function removeServerConfig(pid: number): void {
  const file = serverConfigPath();
  if (!existsSync(file)) return;
  try {
    const current = JSON.parse(readFileSync(file, "utf8")) as Partial<ServerConfig>;
    if (current.pid === pid) {
      rmSync(file, { force: true });
    }
  } catch {
    // Ignore corrupt or already-removed file on shutdown.
  }
}
