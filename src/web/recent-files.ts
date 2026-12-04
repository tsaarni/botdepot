/**
 * Files and directories the user mentioned with `@`, kept per host in this browser's
 * `localStorage`, so the composer offers them again in any session on that host.
 */
import { useSyncExternalStore } from "react";
import {
  browserPreferences,
  createStoredValue,
  isObject,
  type KeyValueStorage,
  parseRecord,
} from "./stored-value.ts";

const STORAGE_KEY = "botdepot:recent-files";

/** How many recent files each host keeps; the oldest drop out. */
export const RECENT_FILES_LIMIT = 200;

/** A mentioned path and when it was last sent. */
export interface RecentFile {
  /** The path as the host shows it: absolute, or `~/…` under the home directory. A directory ends in `/`. */
  path: string;
  usedAt: number;
}

/** Recent files by `SessionInfo.hostname`. */
type RecentFileMap = Record<string, RecentFile[]>;

export interface RecentFileStore {
  /** The host's recent files, newest first; the same array until it changes. */
  list: (hostname: string) => RecentFile[];
  /** Mark `paths` as used now, moving them to the front. */
  record: (hostname: string, paths: readonly string[], now?: number) => void;
  subscribe: (listener: () => void) => () => void;
}

const EMPTY: RecentFile[] = [];

function parseFiles(raw: unknown): RecentFile[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const files = raw.filter(
    (f): f is RecentFile =>
      isObject(f) &&
      typeof f.path === "string" &&
      typeof f.usedAt === "number" &&
      Number.isFinite(f.usedAt),
  );
  return files.length > 0 ? files : undefined;
}

/** Create a recent-file store over `storage`. */
export function createRecentFileStore(storage?: KeyValueStorage): RecentFileStore {
  const files = createStoredValue<RecentFileMap>(
    storage,
    STORAGE_KEY,
    (raw) => parseRecord(raw, parseFiles),
    (map) => Object.keys(map).length === 0,
  );

  return {
    list: (hostname) => files.get()[hostname] ?? EMPTY,
    record(hostname, paths, now = Date.now()) {
      if (paths.length === 0) return;
      const map = files.get();
      const used = new Set(paths);
      const next = [
        ...[...used].map((path) => ({ path, usedAt: now })),
        ...(map[hostname] ?? EMPTY).filter((f) => !used.has(f.path)),
      ].slice(0, RECENT_FILES_LIMIT);
      files.set({ ...map, [hostname]: next });
    },
    subscribe: files.subscribe,
  };
}

/** This browser's recent files. */
export const recentFiles = createRecentFileStore(browserPreferences);

/** Subscribe a component to the recent files of `hostname`; none when it is unknown. */
export function useRecentFiles(hostname: string | undefined): RecentFile[] {
  return useSyncExternalStore(recentFiles.subscribe, () =>
    hostname ? recentFiles.list(hostname) : EMPTY,
  );
}

/**
 * The host path of a mention typed in a session whose directory shows as `displayCwd`: absolute
 * and `~` mentions as given, relative ones joined to `displayCwd`, with `.` and `..` resolved.
 * `undefined` when `..` climbs above `/` or `~`.
 */
export function mentionPath(displayCwd: string, mention: string): string | undefined {
  const absolute = mention.startsWith("/") || mention === "~" || mention.startsWith("~/");
  const full = absolute ? mention : `${displayCwd.replace(/\/+$/, "")}/${mention}`;
  const root = full.startsWith("~") ? "~/" : "/";
  const isDir = /\/$/.test(full) || /(^|\/)\.\.?$/.test(full);
  const parts: string[] = [];
  for (const part of full.slice(root === "~/" ? 1 : 0).split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  const joined = `${root}${parts.join("/")}`;
  return isDir && parts.length > 0 ? `${joined}/` : joined;
}

/** The mention text for `path` in a session at `displayCwd`: relative inside it, else `path`. */
export function mentionText(displayCwd: string, path: string): string {
  const base = `${displayCwd.replace(/\/+$/, "")}/`;
  return path.startsWith(base) && path.length > base.length ? path.slice(base.length) : path;
}

/** The last name in `path`, without a directory's trailing `/`. */
function baseName(path: string): string {
  const trimmed = path.replace(/\/$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/**
 * The recent files that fit `query`, the text after `@`, in a session at `displayCwd`. Until the
 * query has a `/`, any part of the path may match, ignoring case, and files whose name matches come
 * first; after a `/` the path or its mention text must start with the query. A file whose
 * mention text equals the query is left out, since there is nothing to complete.
 */
export function matchRecentFiles(
  files: readonly RecentFile[],
  displayCwd: string,
  query: string,
): RecentFile[] {
  const fits = files.filter((f) => {
    const text = mentionText(displayCwd, f.path);
    if (text === query) return false;
    if (query.includes("/")) return text.startsWith(query) || f.path.startsWith(query);
    return f.path.toLowerCase().includes(query.toLowerCase());
  });
  if (query === "" || query.includes("/")) return fits;
  const lower = query.toLowerCase();
  const byName = fits.filter((f) => baseName(f.path).toLowerCase().includes(lower));
  return [...byName, ...fits.filter((f) => !byName.includes(f))];
}

/** The picked mentions that `text` still contains as `@mention` words, for recording on send. */
export function sentMentions(text: string, picked: ReadonlySet<string>): string[] {
  const words = text.split(/\s+/).filter((w) => w.startsWith("@"));
  return [...new Set(words.map((w) => w.slice(1)))].filter((m) => picked.has(m));
}
