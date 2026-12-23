/** Write files to a session's host for the tools that save into the workspace. */
import type { HostWriteResult } from "../../protocol/ws-host.ts";
import { HostFsError } from "../../shared/host-fs.ts";
import type { SessionFileProvider } from "./host-rpc.ts";

/** Files written, or why not, as text for the agent. */
export type HostWriteOutcome =
  | { ok: true; written: HostWriteResult[] }
  | { ok: false; text: string };

/**
 * Write `files` in order on the session's host, creating parent directories and replacing
 * existing files. Paths are relative to the session's directory or absolute. Stops at the first
 * failure; files written before it stay. `provider` is null when the host is not connected.
 */
export async function writeHostFiles(
  provider: SessionFileProvider | null,
  files: readonly { path: string; data: Uint8Array }[],
): Promise<HostWriteOutcome> {
  if (!provider) {
    return { ok: false, text: "The session's host is not connected, so no files can be written." };
  }
  const written: HostWriteResult[] = [];
  for (const file of files) {
    try {
      written.push(await provider.write(file.path, file.data));
    } catch (err) {
      if (err instanceof HostFsError && err.code === "METHOD_NOT_FOUND") {
        return {
          ok: false,
          text: "This host's `botdepot attach` cannot write files. Restart it with the current version.",
        };
      }
      return {
        ok: false,
        text: `Could not write ${file.path}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: true, written };
}
