/** `useSearch`, the conversations that have some text. */
import { useEffect, useState } from "react";
import type { SearchGroup, SearchResponse } from "../../../protocol/rest-api.ts";

/** How long typing must stop before the search starts, in ms. */
const TYPING_MS = 150;

interface Found {
  query: string;
  groups: SearchGroup[];
  failed?: true;
}

/** What the last search that is done found, also while the one for `query` still runs. An empty `query` asks nothing. */
export function useSearch(query: string): Found {
  const [found, setFound] = useState<Found>({ query: "", groups: [] });
  useEffect(() => {
    if (!query) {
      setFound({ query, groups: [] });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const search = async () => {
      const headers = { "X-Botdepot-UI": "1" };
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { headers, signal });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      setFound({ query, ...((await res.json()) as SearchResponse) });
    };
    const timer = window.setTimeout(() => {
      search().catch(() => {
        if (!signal.aborted) setFound({ query, groups: [], failed: true });
      });
    }, TYPING_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  return found;
}
