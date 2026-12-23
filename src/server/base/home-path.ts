/** Paths on the server's own host, from `config.yaml` and the launch dialog: `~` expansion and directory lookups. */
import { readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** `~` and `~/…` expand to `home`, as a shell would; anything else stays as it is. */
export function expandTilde(value: string, home = os.homedir()): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? path.join(home, value.slice(2)) : value;
}

/** An absolute path from an absolute or `~`-relative one; `undefined` for a relative path. */
export function resolveHomePath(value: string, home = os.homedir()): string | undefined {
  const expanded = expandTilde(value.trim(), home);
  return path.isAbsolute(expanded) ? path.resolve(expanded) : undefined;
}

export function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Sorted subdirectory names of `dir`, following symlinks; empty when it cannot be read. */
export function listSubdirectories(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() || (d.isSymbolicLink() && isDirectory(path.join(dir, d.name))))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}
