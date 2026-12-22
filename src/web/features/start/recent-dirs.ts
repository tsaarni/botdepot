/** `recentDirs`: the directories of earlier sessions on the server host, offered by the launch form. */
import type { SessionInfo } from "../../../protocol/ws-ui.ts";

/** A directory an earlier session ran in. */
export interface RecentDir {
  cwd: string;
  displayCwd: string;
}

/** Distinct directories of sessions on `hostname`, most recently updated first, at most `limit`. */
export function recentDirs(
  sessions: readonly Pick<SessionInfo, "cwd" | "displayCwd" | "hostname" | "updatedAt">[],
  hostname: string | undefined,
  limit: number,
): RecentDir[] {
  if (!hostname) return [];
  const seen = new Set<string>();
  const out: RecentDir[] = [];
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (s.hostname !== hostname || seen.has(s.cwd)) continue;
    seen.add(s.cwd);
    out.push({ cwd: s.cwd, displayCwd: s.displayCwd });
    if (out.length === limit) break;
  }
  return out;
}

/**
 * The recent directories that fit what is typed: by substring until the input has a `/`, then by
 * prefix. A directory equal to the input is left out, since there is nothing to complete.
 */
export function matchRecentDirs(dirs: readonly RecentDir[], input: string): RecentDir[] {
  const typed = input.replace(/\/+$/, "");
  return dirs.filter((d) => {
    if (d.displayCwd === typed || d.cwd === typed) return false;
    if (!input.includes("/")) return d.displayCwd.includes(input);
    return d.displayCwd.startsWith(input) || d.cwd.startsWith(input);
  });
}
