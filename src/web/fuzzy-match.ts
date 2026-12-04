/**
 * Fuzzy name matching for completion menus: a query matches a name that starts with it, contains
 * it, or contains its characters in order, ignoring case.
 */

/** How a name matched: lower ranks sort first. */
export interface FuzzyMatch {
  /** `0` the name starts with the query, `1` it contains it, `2` it contains its characters in order. */
  rank: 0 | 1 | 2;
  /** Indexes of the matched characters in the name, for highlighting. */
  positions: number[];
}

function range(start: number, length: number): number[] {
  return Array.from({ length }, (_, i) => start + i);
}

/** How `name` matches `query`, or `undefined` when it does not. An empty query matches every name. */
export function fuzzyMatch(name: string, query: string): FuzzyMatch | undefined {
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const at = lowerName.indexOf(lowerQuery);
  if (at === 0) return { rank: 0, positions: range(0, query.length) };
  if (at > 0) return { rank: 1, positions: range(at, query.length) };
  const positions: number[] = [];
  let from = 0;
  for (const ch of lowerQuery) {
    const i = lowerName.indexOf(ch, from);
    if (i < 0) return undefined;
    positions.push(i);
    from = i + 1;
  }
  return { rank: 2, positions };
}
