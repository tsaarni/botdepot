/** Hook that lists a directory on a session's host, for path completion in the composer and the file list. */
import { useEffect, useState } from "react";
import { fetchSessionFile } from "../../data/files/file-fetch.ts";
import type { PathEntry } from "./path-completion.ts";

/** How long a listing is reused before it is loaded again, so new files show up. */
const FRESH_MS = 10_000;

/** Listings loaded during this page view, by session and directory. */
const cache = new Map<string, { entries: PathEntry[]; at: number }>();

/** The entries of `dir`, resolved against the session's directory; empty while loading or unknown. */
export function useWorkspaceEntries(sessionId: string, dir: string | undefined): PathEntry[] {
  const cacheKey = dir === undefined ? undefined : `${sessionId}\0${dir}`;
  const [loaded, setLoaded] = useState<{ key: string; entries: PathEntry[] } | null>(null);

  useEffect(() => {
    if (cacheKey === undefined || dir === undefined) return;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < FRESH_MS) return;
    const controller = new AbortController();
    fetchSessionFile(sessionId, dir, undefined, controller.signal)
      .then((view) => {
        const entries =
          view.kind === "directory"
            ? view.entries.map((e) => ({ name: e.name, isDir: e.isDirectory }))
            : [];
        cache.set(cacheKey, { entries, at: Date.now() });
        setLoaded({ key: cacheKey, entries });
      })
      .catch(() => {
        // A missing directory (often a prose word with `/`) or an offline host lists nothing
        // until the listing goes stale, so typing does not retry it on every change.
        if (controller.signal.aborted) return;
        cache.set(cacheKey, { entries: [], at: Date.now() });
        setLoaded({ key: cacheKey, entries: [] });
      });
    return () => controller.abort();
  }, [sessionId, dir, cacheKey]);

  if (cacheKey === undefined) return [];
  return cache.get(cacheKey)?.entries ?? (loaded?.key === cacheKey ? loaded.entries : []);
}
