/** The context a submitted HTML page gives with `postMessage`, cleaned before the reader sees it. */

/** The most characters taken, since a page can post any amount of text. */
const MAX_CONTEXT_CHARS = 10_000;

/**
 * The text of a `ui/update-model-context` message a page posted, as plain text; empty when the page
 * takes its context back, and undefined for any other message. The method and its text content are
 * named as in MCP Apps, without the rest of that protocol. The page may have been written to
 * mislead, so characters the reader could not see are removed, and a longer text is cut and marked.
 */
export function pageContext(message: unknown): string | undefined {
  const { method, params } = (message ?? {}) as {
    method?: unknown;
    params?: { content?: unknown } | null;
  };
  if (method !== "ui/update-model-context" || !Array.isArray(params?.content)) return undefined;
  const block = params.content[0] as { type?: unknown; text?: unknown } | null | undefined;
  if (block?.type !== "text" || typeof block.text !== "string") return undefined;
  const visible = block.text
    .slice(0, MAX_CONTEXT_CHARS)
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n\t]|[\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
    // Blank runs could push text out of view. U+2800 is an empty Braille cell.
    .replace(/[\t\p{Zs}\u2800]+/gu, " ")
    .replace(/\n\s*\n/g, "\n\n")
    .trim();
  return block.text.length > MAX_CONTEXT_CHARS ? `${visible}… (cut)` : visible;
}
