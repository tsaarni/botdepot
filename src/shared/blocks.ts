/** Pure top-level Markdown/MDX block splitter shared between server compiler and React client. */

/** A bullet or ordered list item marker at the start of a line. */
const listItem = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** An indented line, which continues the content of the list item above it. */
const indented = /^(?: {2,}|\t)/;

/** An inline code span, kept as is, or a `<message>`, `</message>`, or `<\/message>` tag. */
const messageTag = /(`+)[^\n]*?\1|<\\?\/?message\b/g;

/**
 * `line` with BotDepot's own `<message>` envelope tags backslash-escaped, so they show as the
 * text they are. Agents quote these tags back; parsed as HTML or JSX they would render an unknown
 * element, or, as a raw HTML block, swallow every line up to the next blank one.
 */
export function escapeMessageTags(line: string): string {
  return line.replace(messageTag, (match, ticks?: string) =>
    ticks ? match : `\\${match.replace("\\", "\\\\")}`,
  );
}

/**
 * Splits Markdown into top-level blocks at blank lines, keeping fenced code, `$$` display
 * math, JSX components, and lists (with their indented tables, code, and paragraphs) whole.
 * Outside code and math, `<message>` envelope tags are escaped (see `escapeMessageTags`).
 */
export function splitMarkdownBlocks(input: string): string[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let current: string[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let openJsxTag: string | null = null;
  let inMath = false;
  /** A blank line was seen; it ends the block unless the next line continues a list. */
  let blankPending = false;

  const flush = () => {
    const joined = current.join("\n").trim();
    if (joined) blocks.push(joined);
    current = [];
  };

  for (const line of lines) {
    if (fenceChar) {
      current.push(line);
      const closeMatch = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).exec(line);
      if (closeMatch) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (inMath) {
      current.push(line);
      if (line.includes("$$")) inMath = false;
      continue;
    }

    if (openJsxTag) {
      current.push(escapeMessageTags(line));
      if (line.includes(`</${openJsxTag}>`)) {
        openJsxTag = null;
        flush();
      }
      continue;
    }

    if (line.trim() === "") {
      if (current.length > 0) blankPending = true;
      continue;
    }

    if (blankPending) {
      blankPending = false;
      const continuesList =
        current.some((l) => listItem.test(l)) && (indented.test(line) || listItem.test(line));
      if (continuesList) current.push("");
      else flush();
    }

    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceOpen) {
      fenceChar = fenceOpen[1][0] as "`" | "~";
      fenceLen = fenceOpen[1].length;
      current.push(line);
      continue;
    }

    if (/^\s*\$\$/.test(line) && line.split("$$").length === 2) {
      inMath = true;
      current.push(line);
      continue;
    }

    if (/^\s*<[A-Z][A-Za-z0-9]*\b[^>]*\/>\s*$/.test(line)) {
      flush();
      blocks.push(line.trim());
      continue;
    }

    const jsxOpen = /^\s*<([A-Z][A-Za-z0-9]*)\b[^>]*>\s*$/.exec(line);
    if (jsxOpen && !line.includes(`</${jsxOpen[1]}>`)) {
      flush();
      openJsxTag = jsxOpen[1];
      current.push(line);
      continue;
    }

    current.push(escapeMessageTags(line));
  }

  flush();
  return blocks;
}
