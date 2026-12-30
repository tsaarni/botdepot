/** How a search result shows what matched: its text in runs, and the piece to find in the timeline. */

/** Finds each of the words of `query` in any case; null without words. The longest come first, so "team" does not cut "teammate". */
function wordPattern(query: string): RegExp | null {
  const words = [...new Set(query.split(/\s+/).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (words.length === 0) return null;
  return new RegExp(`(${words.map(literal).join("|")})`, "gi");
}

/** `word` as a pattern that matches only itself. */
const literal = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `text` in runs, with those that match a word of `query` marked. `start` is where a run begins. */
export function matchRuns(
  text: string,
  query: string,
): { text: string; start: number; matched: boolean }[] {
  const pattern = wordPattern(query);
  if (!pattern) return [{ text, start: 0, matched: false }];
  let start = 0;
  return text.split(pattern).flatMap((part, i) => {
    const run = { text: part, start, matched: i % 2 === 1 };
    start += part.length;
    return part ? [run] : [];
  });
}

/** What of `snippet` to flash in the timeline: the whole query as it is there, else its first word there. */
export function matchedText(snippet: string, query: string): string {
  const phrase = query.trim().split(/\s+/).map(literal).join(" ");
  return (
    new RegExp(phrase, "i").exec(snippet)?.[0] ??
    matchRuns(snippet, query).find((run) => run.matched)?.text ??
    ""
  );
}
