/** Quoting words for a POSIX shell command line. */

/** Quote a shell word with single quotes unless it only holds safe characters. */
export function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
