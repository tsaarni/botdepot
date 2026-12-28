/** The answer a submitted HTML page gives with `postMessage`, checked before the reader sees it. */

/** The most an answer holds: what a reader takes in before adding it, shown without scrolling. */
const MAX_ANSWER_CHARS = 300;
const MAX_ANSWER_LINES = 5;
/** The most characters cleaned, since a page can post any amount of text. */
const MAX_POSTED_CHARS = 10_000;

/**
 * The answer in a message a page posted, as plain text; empty when the page takes it back, and
 * undefined when the message is no answer. The page may have been written to mislead, so characters
 * the reader could not see are removed, and a longer text is cut and marked.
 */
export function pageAnswer(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const text = (message as { botdepotAnswer?: unknown }).botdepotAnswer;
  if (typeof text !== "string") return undefined;
  const visible = text
    .slice(0, MAX_POSTED_CHARS)
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n\t]|[\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
    // Blank runs could push text out of view. U+2800 is an empty Braille cell.
    .replace(/[\t\p{Zs}\u2800]+/gu, " ")
    .replace(/\n\s*\n/g, "\n\n")
    .trim();
  const short = visible.split("\n", MAX_ANSWER_LINES).join("\n").slice(0, MAX_ANSWER_CHARS);
  return short.length < visible.length || text.length > MAX_POSTED_CHARS
    ? `${short}… (cut)`
    : visible;
}
