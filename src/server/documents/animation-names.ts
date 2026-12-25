/** Finds the nodes of a diagram whose name a script replaced while the text of a step still uses it. */

/** A node of the diagram in one picture. */
export interface NamedNode {
  id: string;
  /** Its label in the diagram. */
  name: string;
  /** What it says now. */
  now: string;
}

/** Words that do not tell which node a text means. */
const COMMON = new Set(
  "a an and are as at be by for from has have if in is it its new no not of off old on one or that the then this to two with".split(
    " ",
  ),
);

/** All words of `text`, also numbers and single letters. The address of a link does not show. */
const written = (text: string): string[] =>
  text.replace(/\]\([^)]*\)/g, "]").match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of `text` that can be a name: as they are compared, and as they are written. */
function wordsOf(text: string): Map<string, string> {
  const words = new Map<string, string>();
  for (const word of written(text)) {
    const lower = word.toLowerCase();
    // One letter is a name only as a capital, such as the B of "Worker B", and "A" and "I" are words.
    const isName = word.length > 1 ? /\p{L}/u.test(word) : /[B-HJ-Z]/.test(word);
    if (!isName || COMMON.has(lower)) continue;
    const key = word.length === 1 ? word : lower.length > 3 ? lower.replace(/s$/, "") : lower;
    if (!words.has(key)) words.set(key, word);
  }
  return words;
}

/**
 * The nodes that show no word of their name any more, each with a word of it that `text` uses. A
 * word that another node or one of `others`, the texts of other things, shows does not count: a
 * reader finds it there.
 */
export function lostNames(
  nodes: readonly NamedNode[],
  others: readonly string[],
  text: string,
): (NamedNode & { word: string })[] {
  if (nodes.every(({ name, now }) => name === now)) return [];
  const used = wordsOf(text);
  const shown = new Set(
    [...nodes.map(({ now }) => now), ...others].flatMap((one) => [...wordsOf(one).keys()]),
  );
  return nodes.flatMap((node) => {
    const words = [...wordsOf(node.name).keys()];
    const now = wordsOf(node.now);
    const isKept =
      words.some((word) => now.has(word)) ||
      // The A of "Node A", or the 1 of "Worker 1".
      written(node.now).some(
        (word) => /^(\p{Lu}|\p{N}+)$/u.test(word) && written(node.name).includes(word),
      );
    if (isKept) return [];
    const word = words.find((one) => used.has(one) && !shown.has(one));
    return word ? [{ ...node, word: used.get(word) as string }] : [];
  });
}
