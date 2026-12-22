/** Sessions ordered and grouped for the sessions drawer: by recent activity or by directory. */
import type { SessionInfo } from "../../../protocol/ws-ui.ts";

/** How the drawer orders its sessions. */
export type DrawerSort = "recent" | "directory";

/** A run of sessions under one drawer heading. */
export interface SessionGroup {
  /** Stable key: a time bucket name, or the host and directory. */
  key: string;
  /** The heading: `Today`, or the directory's last segment such as `web-agent`. */
  label: string;
  /** Muted text after the label: the parent directory and host, empty for time buckets. */
  detail: string;
  /** The full path, for a tooltip; empty for time buckets. */
  title: string;
  sessions: SessionInfo[];
}

/** Case-insensitive natural string comparison for stable directory ordering. */
function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** Sessions alphabetically by title, tie-broken by id, so no time ever moves a row. */
function byTitle(sessions: SessionInfo[]): SessionInfo[] {
  return [...sessions].sort((a, b) => compareText(a.title, b.title) || a.id.localeCompare(b.id));
}

/**
 * Group sessions by host and `cwd`. Groups are ordered alphabetically by directory name (then
 * parent/host), and sessions inside each group alphabetically by title, so activity never moves
 * rows.
 */
export function groupSessionsByDirectory(
  sessions: SessionInfo[],
  homeHost = primaryHost(sessions),
): SessionGroup[] {
  const groups = new Map<string, SessionGroup>();
  for (const session of byTitle(sessions)) {
    const key = `${session.hostname ?? ""}\0${session.cwd}`;
    let group = groups.get(key);
    if (!group) {
      const { name, parent } = splitDirectory(session.displayCwd);
      group = {
        key,
        label: name,
        detail: remoteHost(session, homeHost) ? `${session.hostname}:${parent}` : parent,
        title: session.hostname ? `${session.hostname}:${session.displayCwd}` : session.displayCwd,
        sessions: [],
      };
      groups.set(key, group);
    }
    group.sessions.push(session);
  }
  return [...groups.values()].sort(
    (a, b) =>
      compareText(a.label, b.label) || compareText(a.detail, b.detail) || compareText(a.key, b.key),
  );
}

/** The host most sessions run on; the drawer names only the other hosts. */
export function primaryHost(sessions: SessionInfo[]): string | undefined {
  const counts = new Map<string, number>();
  for (const s of sessions) {
    if (s.hostname) counts.set(s.hostname, (counts.get(s.hostname) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [host, n] of counts) {
    if (best === undefined || n > (counts.get(best) ?? 0)) best = host;
  }
  return best;
}

/** The session's host when it is not the primary host. */
export function remoteHost(session: SessionInfo, homeHost: string | undefined): string | undefined {
  return session.hostname && session.hostname !== homeHost ? session.hostname : undefined;
}

/**
 * Group sessions newest activity first into `Today`, `Yesterday`, `This week`, and `Older`.
 * When `pinnedUpdatedAt` is given, each known session uses its snapshotted timestamp so rows
 * do not jump while the drawer stays open.
 */
export function groupSessionsByTime(
  sessions: SessionInfo[],
  now = Date.now(),
  pinnedUpdatedAt?: ReadonlyMap<string, number>,
): SessionGroup[] {
  const updatedAtOf = (s: SessionInfo) => pinnedUpdatedAt?.get(s.id) ?? s.updatedAt;
  const ordered = [...sessions].sort(
    (a, b) =>
      updatedAtOf(b) - updatedAtOf(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id),
  );
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const startOfToday = today.getTime();
  const day = 24 * 60 * 60 * 1000;
  const buckets: [string, number][] = [
    ["Today", startOfToday],
    ["Yesterday", startOfToday - day],
    ["This week", startOfToday - 6 * day],
    ["Older", Number.NEGATIVE_INFINITY],
  ];
  const groups: SessionGroup[] = [];
  for (const session of ordered) {
    const label = buckets.find(([, start]) => updatedAtOf(session) >= start)?.[0] ?? "Older";
    let group = groups.at(-1);
    if (group?.label !== label) {
      group = { key: label, label, detail: "", title: "", sessions: [] };
      groups.push(group);
    }
    group.sessions.push(session);
  }
  return groups;
}

/**
 * A directory's last segment, and up to two segments before it, from `SessionInfo.displayCwd`:
 * `~/hobby/web-agent` gives `web-agent` under `~/hobby`; the home directory itself is named `~`.
 */
export function splitDirectory(displayCwd: string): { name: string; parent: string } {
  const underHome = displayCwd === "~" || displayCwd.startsWith("~/");
  const parts = (underHome ? displayCwd.slice(1) : displayCwd).split("/").filter(Boolean);
  if (parts.length === 0) return { name: displayCwd, parent: "" };
  const name = parts.at(-1) ?? displayCwd;
  const rest = parts.slice(0, -1);
  const root = underHome ? "~" : "";
  if (rest.length === 0) return { name, parent: root || "/" };
  const elided = rest.length > 2 ? "/…" : "";
  return { name, parent: `${root}${elided}/${rest.slice(-2).join("/")}` };
}
