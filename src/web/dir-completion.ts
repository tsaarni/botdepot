/** Shell-style directory completion: split a typed path, match subdirectory names, and apply Tab. */

/** What the typed path completes to. */
export interface DirCompletion {
  /** The typed text up to and including its last `/`: the directory whose names complete it. */
  parent: string;
  /** The text after the last `/`. */
  partial: string;
  /** Names in `parent` that start with `partial`, sorted; hidden ones only when `partial` starts with `.`. */
  matches: string[];
  /** The longest prefix all matches share; at least `partial` when there are matches. */
  common: string;
}

/** The directory to list for `input`, or `undefined` before the user has typed a `/`. */
export function completionParent(input: string): string | undefined {
  const slash = input.lastIndexOf("/");
  return slash < 0 ? undefined : input.slice(0, slash + 1);
}

function commonPrefix(names: string[]): string {
  let prefix = names[0] ?? "";
  for (const name of names) {
    while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/** Complete `input` from `names`, the subdirectories of its parent directory. */
export function completeDir(input: string, names: readonly string[]): DirCompletion {
  const parent = completionParent(input) ?? "";
  const partial = input.slice(parent.length);
  const showHidden = partial.startsWith(".");
  const matches = names
    .filter((name) => name.startsWith(partial) && (showHidden || !name.startsWith(".")))
    .sort();
  return { parent, partial, matches, common: commonPrefix(matches) };
}

/** The input after Tab: `chosen` or the only match completes with `/`; else the common prefix. */
export function applyTab(completion: DirCompletion, chosen?: string): string | undefined {
  const { parent, partial, matches, common } = completion;
  if (chosen !== undefined) return `${parent}${chosen}/`;
  if (matches.length === 1) return `${parent}${matches[0]}/`;
  if (common.length > partial.length) return `${parent}${common}`;
  return undefined;
}
