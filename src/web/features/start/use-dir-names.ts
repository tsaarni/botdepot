/** Hook that loads the subdirectory names of a server-host directory for launch completion. */
import { useEffect, useState } from "react";
import type { DirListResponse } from "../../../protocol/rest-api.ts";

/** Listings already loaded during this page view, by the directory as typed. */
const cache = new Map<string, string[]>();

async function fetchDirNames(dir: string, signal: AbortSignal): Promise<string[]> {
  const res = await fetch(`/api/dirs?${new URLSearchParams({ path: dir })}`, {
    headers: { "X-Botdepot-UI": "1" },
    signal,
  });
  if (!res.ok) return [];
  return ((await res.json()) as DirListResponse).names;
}

/** The subdirectory names of `dir` (absolute or `~`-relative); empty while loading or unknown. */
export function useDirNames(dir: string | undefined): readonly string[] {
  const [loaded, setLoaded] = useState<{ dir: string; names: string[] } | null>(null);

  useEffect(() => {
    if (!dir || cache.has(dir)) return;
    const controller = new AbortController();
    fetchDirNames(dir, controller.signal)
      .then((names) => {
        cache.set(dir, names);
        setLoaded({ dir, names });
      })
      .catch(() => {
        // Aborted by a newer directory, or the server is unreachable: no suggestions.
      });
    return () => controller.abort();
  }, [dir]);

  if (!dir) return [];
  return cache.get(dir) ?? (loaded?.dir === dir ? loaded.names : []);
}
