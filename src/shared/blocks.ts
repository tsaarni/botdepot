/** Pure top-level Markdown/MDX block splitter shared between server compiler and React client. */
import { FRAME_TAG_START } from "./team-frame.ts";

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

/** Where a scan of a JSX opening tag is: its `{}` depth and the quote of an open string. */
interface TagScan {
  depth: number;
  quote: string | null;
}

/**
 * Scans one line of a JSX opening tag, which may hold `{expressions}` across lines, such as a
 * `source` JSON object with `->` and blank lines. Returns the index after the tag's `>`, or -1 when the
 * tag goes on to the next line.
 */
function scanOpeningTag(line: string, scan: TagScan): number {
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (scan.quote) {
      if (c === "\\" && scan.depth > 0) i += 1;
      else if (c === scan.quote) scan.quote = null;
    } else if (c === '"' || c === "'" || (c === "`" && scan.depth > 0)) {
      scan.quote = c;
    } else if (c === "/" && line[i + 1] === "/" && scan.depth > 0) {
      return -1;
    } else if (c === "{") {
      scan.depth += 1;
    } else if (c === "}") {
      scan.depth -= 1;
    } else if (c === ">" && scan.depth === 0) {
      return i + 1;
    }
  }
  return -1;
}

/**
 * Splits Markdown into top-level blocks at blank lines, keeping fenced code, `$$` display
 * math, JSX components, and lists (with their indented tables, code, and paragraphs) whole.
 * Outside code and math, team chat frame tags are escaped.
 */
export function splitMarkdownBlocks(input: string): string[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let current: string[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let openJsxTag: string | null = null;
  /** A component's opening tag that started at `current[start]` and has not ended yet. */
  let openingTag: (TagScan & { name: string; start: number }) | null = null;
  let inMath = false;
  /** A blank line was seen; it ends the block unless the next line continues a list. */
  let blankPending = false;

  const flush = () => {
    const joined = current.join("\n").trim();
    if (joined) blocks.push(joined);
    current = [];
  };

  /**
   * Adds a line of `openingTag`. When the tag ends, a component alone on its lines becomes its own
   * block, or waits for its closing tag; a tag with text after it, such as an inline `<Icon />`,
   * stays in the paragraph.
   */
  const continueOpeningTag = (line: string) => {
    if (!openingTag) return;
    current.push(line);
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
    flush();
    current = tagLines;
    if (rest.trim() || line.slice(0, end).trimEnd().endsWith("/>")) flush();
    else openJsxTag = name;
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

    if (openingTag && (line.trim() || openingTag.depth > 0)) {
      continueOpeningTag(line);
      continue;
    }
    if (openingTag) {
      // Only an `{expression}` spans a blank line, so this was text such as `<Ctrl` in a paragraph.
      for (let i = openingTag.start; i < current.length; i += 1) {
        current[i] = escapeFrameTagsOutsideCode(current[i]);
      }
      openingTag = null;
    }

    if (openJsxTag) {
      current.push(escapeFrameTagsOutsideCode(line));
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

    const jsxOpen = /^\s*<([A-Z][A-Za-z0-9]*)\b/.exec(line);
    if (jsxOpen) {
      openingTag = { name: jsxOpen[1], start: current.length, depth: 0, quote: null };
      continueOpeningTag(line);
      continue;
    }

    current.push(escapeFrameTagsOutsideCode(line));
  }

  flush();
  return blocks;
}
