/**
 * Shell-style path completion: split a typed path at its last `/`, match the names in that
 * directory, and apply Tab. The launch form completes server directories with it and the composer
 * completes `@` mentions of workspace files.
 */
import { fuzzyMatch } from "./fuzzy-match.ts";

/** One name in a directory listing. */
export interface PathEntry {
  name: string;
  isDir: boolean;
}

/** What the typed path completes to. */
export interface PathCompletion {
  /** The typed text up to and including its last `/`: the directory whose names complete it. */
  parent: string;
  /** The text after the last `/`. */
  partial: string;
  /**
   * Entries whose name fits `partial` (`fuzzyMatch`): names that start with it, then names that
   * contain it, then names that contain its characters in order, each by name. Hidden entries
   * only when `partial` starts with `.`.
   */
  matches: PathEntry[];
  /**
   * Matches that start with `partial` (exact case when any exist, else case-insensitive).
   */
  prefixed: PathEntry[];
  /**
   * The longest prefix shared by `prefixed`, or empty when there are none.
   */
  common: string;
}

/** The directory to list for `input`, or `undefined` before the user has typed a `/`. */
export function completionParent(input: string): string | undefined {
  const slash = input.lastIndexOf("/");
  return slash < 0 ? undefined : input.slice(0, slash + 1);
}

/**
 * The directory to list for a mention: the typed parent, which the server resolves against the
 * session's directory (absolute and `~` paths as given), or `.` for a bare name.
 */
export function mentionDir(input: string): string {
  return completionParent(input) ?? ".";
}

/** The text an entry completes to: directories end in `/`. */
export function entryText(entry: PathEntry): string {
  return entry.isDir ? `${entry.name}/` : entry.name;
}

function commonPrefix(names: string[]): string {
  let prefix = names[0] ?? "";
  for (const name of names) {
    while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/** Complete `input` from `entries`, the listing of its parent directory. */
export function completePath(input: string, entries: readonly PathEntry[]): PathCompletion {
  const parent = completionParent(input) ?? "";
  const partial = input.slice(parent.length);
  const showHidden = partial.startsWith(".");
  const ranked = entries.flatMap((entry) => {
    if (!showHidden && entry.name.startsWith(".")) return [];
    const match = fuzzyMatch(entry.name, partial);
    return match ? [{ entry, rank: match.rank }] : [];
  });
  ranked.sort(
    (a, b) =>
      a.rank - b.rank || (a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0),
  );
  const matches = ranked.map((r) => r.entry);
  const lower = partial.toLowerCase();
  const exactPrefixed = matches.filter((e) => e.name.startsWith(partial));
  const prefixed =
    exactPrefixed.length > 0
      ? exactPrefixed
      : matches.filter((e) => e.name.toLowerCase().startsWith(lower));
  return {
    parent,
    partial,
    matches,
    prefixed,
    common: commonPrefix(prefixed.map((e) => e.name)),
  };
}

/** The path after Tab, and the entry it completed when it completed a whole one. */
export interface TabResult {
  text: string;
  entry?: PathEntry;
}

/**
 * Shell-style Tab completion from prefix matches: completes the only prefix match in full,
 * or extends to the longest shared prefix when several start with what was typed.
 */
export function tabCompletion(completion: PathCompletion): TabResult | undefined {
  const { parent, partial, prefixed, common } = completion;
  if (prefixed.length === 1) {
    return { text: `${parent}${entryText(prefixed[0])}`, entry: prefixed[0] };
  }
  if (common.length >= partial.length && common !== partial) return { text: `${parent}${common}` };
  return undefined;
}
