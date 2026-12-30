/** What a submitted HTML page posts with `postMessage`, its context and its errors, cleaned before the reader sees it. */

/** The most characters taken, since a page can post any amount of text. */
const MAX_CONTEXT_CHARS = 10_000;
const MAX_ERROR_CHARS = 500;

interface PageMessage {
  method?: unknown;
  params?: { content?: unknown; level?: unknown; data?: unknown } | null;
}

/**
 * The text of a `ui/update-model-context` message a page posted, as plain text; empty when the page
 * takes its context back, and undefined for any other message. The method and its text content are
 * named as in MCP Apps, without the rest of that protocol.
 */
export function pageContext(message: unknown): string | undefined {
  const { method, params } = (message ?? {}) as PageMessage;
  if (method !== "ui/update-model-context" || !Array.isArray(params?.content)) return undefined;
  const block = params.content[0] as { type?: unknown; text?: unknown } | null | undefined;
  if (block?.type !== "text" || typeof block.text !== "string") return undefined;
  return visibleText(block.text, MAX_CONTEXT_CHARS);
}

/**
 * The error in a `notifications/message` a page posted, the log message of MCP, as one line of
 * plain text; undefined for any other message and an empty text.
 */
export function pageError(message: unknown): string | undefined {
  const { method, params } = (message ?? {}) as PageMessage;
  if (method !== "notifications/message" || params?.level !== "error") return undefined;
  if (typeof params.data !== "string") return undefined;
  return visibleText(params.data, MAX_ERROR_CHARS).replace(/\n+/g, " ") || undefined;
}

/**
 * The page may have been written to mislead, so characters the reader could not see are removed,
 * and a longer text is cut and marked.
 */
function visibleText(text: string, maxChars: number): string {
  const visible = text
    .slice(0, maxChars)
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n\t]|[\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
    // Blank runs could push text out of view. U+2800 is an empty Braille cell.
    .replace(/[\t\p{Zs}\u2800]+/gu, " ")
    .replace(/\n\s*\n/g, "\n\n")
    .trim();
  return text.length > maxChars ? `${visible}… (cut)` : visible;
}
