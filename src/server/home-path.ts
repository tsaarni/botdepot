/** `~` expansion for paths in `config.yaml` and in launch requests from the browser. */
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
