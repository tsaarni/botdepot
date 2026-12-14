/** Turn line selections in a file view into `lines` prompt references. */
import type { HighlightedLine } from "../protocol/rest-api.ts";
import type { PromptReference } from "../protocol/ws-ui.ts";

const MAX_QUOTE_CHARS = 4000;

/**
 * A reference to lines `startLine`..`endLine` of the file at `path`, holding their text as shown.
 * Text past 4000 characters is cut and marked `… (truncated)`. Returns `null` when no shown line
 * falls in the range.
 */
export function lineQuote(
  path: string,
  lines: readonly HighlightedLine[],
  range: { startLine: number; endLine: number },
  fromSessionId?: string,
): Extract<PromptReference, { kind: "lines" }> | null {
  const picked = lines.filter(
    (line) => line.lineNumber >= range.startLine && line.lineNumber <= range.endLine,
  );
  if (picked.length === 0) return null;
  const raw = picked.map((line) => line.tokens.map((tok) => tok.content).join("")).join("\n");
  const text = raw.length > MAX_QUOTE_CHARS ? `${raw.slice(0, MAX_QUOTE_CHARS)}… (truncated)` : raw;
  return {
    kind: "lines",
    path,
    startLine: picked[0].lineNumber,
    endLine: picked[picked.length - 1].lineNumber,
    text,
    ...(fromSessionId ? { fromSessionId } : {}),
  };
}

/**
 * The lines a DOM selection covers inside rows marked `data-line`, or `null` when it starts or
 * ends outside them. A selection that ends at the very start of a row leaves that row out.
 */
export function selectedLineRange(range: Range): { startLine: number; endLine: number } | null {
  const lineOf = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-line]");
  const startRow = lineOf(range.startContainer);
  const endRow = lineOf(range.endContainer);
  if (!startRow || !endRow) return null;
  const startLine = Number(startRow.dataset.line);
  let endLine = Number(endRow.dataset.line);
  if (endLine > startLine && range.endOffset === 0) {
    const atRowStart = document.createRange();
    atRowStart.setStart(endRow, 0);
    atRowStart.setEnd(range.endContainer, range.endOffset);
    if (atRowStart.toString() === "") endLine -= 1;
  }
  return { startLine, endLine };
}
