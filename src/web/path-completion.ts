/**
 * Shell-style path completion: split a typed path at its last `/`, match the names in that
 * directory, and apply Tab. The launch form completes server directories with it and the composer
 * completes `@` mentions of workspace files.
 */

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
  /** Entries whose name starts with `partial`, sorted; hidden ones only when `partial` starts with `.`. */
  matches: PathEntry[];
  /** The longest prefix all matches share; at least `partial` when there are matches. */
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
  const matches = entries
    .filter((e) => e.name.startsWith(partial) && (showHidden || !e.name.startsWith(".")))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { parent, partial, matches, common: commonPrefix(matches.map((e) => e.name)) };
}

/** The path after Tab, and the entry it completed when it completed a whole one. */
export interface TabResult {
  text: string;
  entry?: PathEntry;
}

/** Tab: `chosen` or the only match completes in full; else the common prefix, if it adds anything. */
export function tabCompletion(
  completion: PathCompletion,
  chosen?: PathEntry,
): TabResult | undefined {
  const { parent, partial, matches, common } = completion;
  const entry = chosen ?? (matches.length === 1 ? matches[0] : undefined);
  if (entry) return { text: `${parent}${entryText(entry)}`, entry };
  if (common.length > partial.length) return { text: `${parent}${common}` };
  return undefined;
}
