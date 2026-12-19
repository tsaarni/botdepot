/** Top-level Markdown block splitter for the server's block compiler. */
import { FRAME_TAG_START } from "../shared/team-frame.ts";

/** A bullet or ordered list item marker at the start of a line. */
const listItem = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** An indented line, which continues the content of the list item above it. */
const indented = /^(?: {2,}|\t)/;

/** An inline code span, kept as is, or the `<` of a team chat frame tag. */
const frameTag = new RegExp(`(\`+)[^\n]*?\\1|${FRAME_TAG_START}`, "gi");

/**
 * `line` with the `<` of team chat frame tags written as `&lt;`, outside inline code. Agents quote
 * frames back; parsed as HTML or JSX they would render an unknown element, or, as a raw HTML
 * block, swallow every line up to the next blank one.
 */
function escapeFrameTagsOutsideCode(line: string): string {
  return line.replace(frameTag, (match, ticks?: string) => (ticks ? match : "&lt;"));
}

/**
 * Scans one line of a JSX opening tag, which may span lines, for the `>` that ends it, skipping
 * `>` in quoted attribute values. Returns the index after the `>`, or -1 when the tag goes on to
 * the next line. `scan.quote` carries an open quote across lines.
 */
function scanOpeningTag(line: string, scan: { quote: string | null }): number {
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (scan.quote) {
      if (c === scan.quote) scan.quote = null;
    } else if (c === '"' || c === "'") {
      scan.quote = c;
    } else if (c === ">") {
      return i + 1;
    }
  }
  return -1;
}

/** One top-level block: its Markdown, and where it ends in the input. */
export interface MarkdownBlock {
  /** The block's lines, trimmed, with `\r\n` as `\n` and frame tags escaped outside code. */
  source: string;
  /** The offset in the input just after the block's last line. */
  end: number;
}

/**
 * Splits Markdown into top-level blocks at blank lines, keeping fenced code, `$$` display
 * math, JSX components, and lists (with their indented tables, code, and paragraphs) whole.
 * Outside code and math, team chat frame tags are escaped.
 */
export function splitMarkdownBlocks(input: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let current: string[] = [];
  /** Where each line of `current` ends in `input`. */
  let ends: number[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let openJsxTag: string | null = null;
  /** A component's opening tag that started at `current[start]` and has not ended yet. */
  let openingTag: { quote: string | null; name: string; start: number } | null = null;
  let inMath = false;
  /** A blank line was seen; it ends the block unless the next line continues a list. */
  let blankPending = false;

  const flush = () => {
    const joined = current.join("\n").trim();
    if (joined) blocks.push({ source: joined, end: ends[ends.length - 1] ?? 0 });
    current = [];
    ends = [];
  };
  let lineEnd = 0;
  const push = (line: string) => {
    current.push(line);
    ends.push(lineEnd);
  };

  /**
   * Adds a line of `openingTag`. When the tag ends, a component alone on its lines becomes its own
   * block, or waits for its closing tag; a tag with text after it, such as an inline `<Icon />`,
   * stays in the paragraph.
   */
  const continueOpeningTag = (line: string) => {
    if (!openingTag) return;
    push(line);
    const end = scanOpeningTag(line, openingTag);
    if (end < 0) return;
    const { name, start } = openingTag;
    openingTag = null;
    const rest = line.slice(end);
    if (rest.trim() && !rest.includes(`</${name}>`)) {
      current[current.length - 1] = escapeFrameTagsOutsideCode(line);
      return;
    }
    const tagLines = current.splice(start);
    const tagEnds = ends.splice(start);
    flush();
    current = tagLines;
    ends = tagEnds;
    if (rest.trim() || line.slice(0, end).trimEnd().endsWith("/>")) flush();
    else openJsxTag = name;
  };

  let lineStart = 0;
  for (const raw of input.split("\n")) {
    lineEnd = lineStart + raw.length;
    lineStart = lineEnd + 1;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (fenceChar) {
      push(line);
      const closeMatch = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).exec(line);
      if (closeMatch) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (inMath) {
      push(line);
      if (line.includes("$$")) inMath = false;
      continue;
    }

    if (openingTag && line.trim()) {
      continueOpeningTag(line);
      continue;
    }
    if (openingTag) {
      // A tag never spans a blank line, so this was text such as `<Ctrl` in a paragraph.
      for (let i = openingTag.start; i < current.length; i += 1) {
        current[i] = escapeFrameTagsOutsideCode(current[i]);
      }
      openingTag = null;
    }

    if (openJsxTag) {
      push(escapeFrameTagsOutsideCode(line));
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
      if (continuesList) {
        current.push("");
        ends.push(ends[ends.length - 1] ?? 0);
      } else flush();
    }

    const fenceOpen = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceOpen) {
      fenceChar = fenceOpen[1][0] as "`" | "~";
      fenceLen = fenceOpen[1].length;
      push(line);
      continue;
    }

    if (/^\s*\$\$/.test(line) && line.split("$$").length === 2) {
      inMath = true;
      push(line);
      continue;
    }

    const jsxOpen = /^\s*<([A-Z][A-Za-z0-9]*)\b/.exec(line);
    if (jsxOpen) {
      openingTag = { name: jsxOpen[1], start: current.length, quote: null };
      continueOpeningTag(line);
      continue;
    }

    push(escapeFrameTagsOutsideCode(line));
  }

  flush();
  return blocks;
}
