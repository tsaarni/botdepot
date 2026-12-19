/** Turn selections in a file view into `lines` prompt references: whole lines or exact characters. */
import type { HighlightedLine } from "../../protocol/rest-api.ts";
import type { PromptReference } from "../../protocol/ws-ui.ts";
import type { CodeRange } from "../file-links.ts";

const MAX_QUOTE_CHARS = 4000;

/**
 * A reference to `range` of the file at `path`, holding its text as shown: whole lines, or from
 * `startColumn` on the first line to `endColumn` on the last when both are set. Text past 4000
 * characters is cut and marked `… (truncated)`. A range running past the shown lines is clamped
 * to them, dropping the columns of the clamped end. With `rev`, the file is shown at that git
 * revision. Returns `null` when no shown line falls in it.
 */
export function lineQuote(
  path: string,
  lines: readonly HighlightedLine[],
  range: CodeRange,
  fromSessionId?: string,
  rev?: string,
): Extract<PromptReference, { kind: "lines" }> | null {
  const picked = lines.filter(
    (line) => line.lineNumber >= range.startLine && line.lineNumber <= range.endLine,
  );
  const first = picked[0];
  const last = picked.at(-1);
  if (!first || !last) return null;
  const columns =
    range.startColumn !== undefined &&
    range.endColumn !== undefined &&
    first.lineNumber === range.startLine &&
    last.lineNumber === range.endLine;
  const texts = picked.map((line) => line.tokens.map((tok) => tok.content).join(""));
  if (columns) {
    const end = texts.length - 1;
    texts[end] = texts[end].slice(0, range.endColumn);
    texts[0] = texts[0].slice((range.startColumn ?? 1) - 1);
  }
  const raw = texts.join("\n");
  const text = raw.length > MAX_QUOTE_CHARS ? `${raw.slice(0, MAX_QUOTE_CHARS)}… (truncated)` : raw;
  return {
    kind: "lines",
    path,
    startLine: first.lineNumber,
    endLine: last.lineNumber,
    ...(columns ? { startColumn: range.startColumn, endColumn: range.endColumn } : {}),
    text,
    ...(fromSessionId ? { fromSessionId } : {}),
    ...(rev ? { rev } : {}),
  };
}

/** The code cell of a row marked `data-line`. */
const codeOf = (row: Element) => row.querySelector("[data-line-code]");

const codeLength = (row: Element | null | undefined) =>
  (row && codeOf(row)?.textContent?.length) ?? 0;

/** Characters of row `row`'s code before the point `node`/`offset`; points outside the code count as its start or end. */
function columnBefore(row: Element, node: Node, offset: number): number {
  const code = codeOf(row);
  if (!code) return 0;
  if (code.contains(node)) {
    const before = document.createRange();
    before.setStart(code, 0);
    before.setEnd(node, offset);
    return before.toString().length;
  }
  const after =
    node === row
      ? offset > [...row.childNodes].indexOf(code)
      : Boolean(code.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
  return after ? (code.textContent?.length ?? 0) : 0;
}

/**
 * What a DOM selection covers inside rows marked `data-line`: whole lines when it runs from the
 * start of its first line to the end of its last, otherwise exact characters. A selection that
 * ends at the very start of a row leaves that row out. `null` when it starts or ends outside the
 * rows or covers no characters.
 */
export function selectedCodeRange(range: Range): CodeRange | null {
  const rowOf = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-line]");
  const startRow = rowOf(range.startContainer);
  const endRow = rowOf(range.endContainer);
  if (!startRow || !endRow) return null;
  const scope = startRow.parentElement?.parentElement ?? document;
  const rowAt = (line: number) => scope.querySelector(`[data-line="${line}"]`);

  let startLine = Number(startRow.dataset.line);
  let endLine = Number(endRow.dataset.line);
  let start = columnBefore(startRow, range.startContainer, range.startOffset);
  let end = columnBefore(endRow, range.endContainer, range.endOffset);
  // A selection from past the end of one line, or up to the start of the next, leaves it out.
  if (endLine > startLine && start >= codeLength(startRow) && start > 0) {
    startLine += 1;
    start = 0;
  }
  if (endLine > startLine && end === 0) {
    endLine -= 1;
    end = codeLength(rowAt(endLine));
  }
  if (endLine < startLine) return null;
  // Nothing selected within one line, unless the line is empty and taken whole.
  if (endLine === startLine && end <= start) {
    return codeLength(startRow) === 0 ? { startLine, endLine } : null;
  }
  if (start === 0 && end >= codeLength(rowAt(endLine))) return { startLine, endLine };
  return { startLine, endLine, startColumn: start + 1, endColumn: end };
}
