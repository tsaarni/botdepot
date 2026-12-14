/**
 * Pure parsers for host file links (`file://`, workspace paths, `#L10-L25`, `#L6C24-L6C44`) and
 * excerpt line ranges.
 */

/** What a code link points out, from its Markdown title (`[x](a.ts#L3 "bug")`). */
export type MarkKind = "bug" | "question" | "suggestion" | "nit";

const MARK_KINDS: readonly string[] = ["bug", "question", "suggestion", "nit"];

/** The kind a link title names, ignoring case and surrounding space; `undefined` for any other title. */
export function parseMarkKind(title: string | undefined): MarkKind | undefined {
  const kind = title?.trim().toLowerCase();
  return kind && MARK_KINDS.includes(kind) ? (kind as MarkKind) : undefined;
}

/**
 * Lines, or exact characters when columns are set: 1-based, with `endColumn` the last character
 * on `endLine` (inclusive). Columns count UTF-16 code units, a tab as one.
 */
export interface CodeRange {
  startLine: number;
  endLine: number;
  startColumn?: number;
  endColumn?: number;
}

export function sameCodeRange(a: CodeRange, b: CodeRange): boolean {
  return (
    a.startLine === b.startLine &&
    a.endLine === b.endLine &&
    a.startColumn === b.startColumn &&
    a.endColumn === b.endColumn
  );
}

/** The lines, and characters when set, that `target` points at; `null` without lines. */
export function targetRange(target: FileTarget): CodeRange | null {
  const { startLine, endLine, startColumn, endColumn } = target;
  if (startLine === undefined) return null;
  return {
    startLine,
    endLine: endLine ?? startLine,
    ...(startColumn !== undefined && endColumn !== undefined ? { startColumn, endColumn } : {}),
  };
}

/** A numbered place in a file that a reply links to, shown with its number in the file viewer. */
export interface FileMark extends CodeRange {
  number: number;
  kind?: MarkKind;
}

export interface FileTarget {
  path: string;
  startLine?: number;
  endLine?: number;
  /** Exact characters within the lines, as in `CodeRange`; set only together with the lines. */
  startColumn?: number;
  endColumn?: number;
  /** Numbered places in this file from the reply the file was opened from. */
  marks?: FileMark[];
  /** Session whose host/cwd owns this file (set when opening a file from a guest message). */
  sessionId?: string;
  /** A file artifact whose stored copy to show; `path` is then its file name. */
  artifactId?: string;
}

/**
 * Parse a Markdown link href into a host `FileTarget` when it refers to a local/host file
 * (`file:///path#L10-L25`, `/abs/path`, `~/file`, or relative `src/foo.ts#L12`), returning
 * `null` for web/anchor URLs (`http:`, `https:`, `mailto:`, `#section`). GitHub's character
 * form `#L6C24-L6C44` also sets the columns; columns on only one end are ignored.
 */
export function parseFileLinkHref(href: string | undefined): FileTarget | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch && schemeMatch[1].toLowerCase() !== "file") {
    return null;
  }

  let pathPart = trimmed;
  let startLine: number | undefined;
  let endLine: number | undefined;
  let startColumn: number | undefined;
  let endColumn: number | undefined;

  const hashIdx = pathPart.indexOf("#");
  if (hashIdx >= 0) {
    const hash = pathPart.slice(hashIdx + 1);
    pathPart = pathPart.slice(0, hashIdx);
    const lineMatch = /^L?(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C(\d+))?)?$/i.exec(hash);
    if (lineMatch) {
      startLine = Number.parseInt(lineMatch[1], 10);
      endLine = lineMatch[3] ? Number.parseInt(lineMatch[3], 10) : startLine;
      if (lineMatch[2] && lineMatch[4] && endLine >= startLine) {
        startColumn = Number.parseInt(lineMatch[2], 10);
        endColumn = Number.parseInt(lineMatch[4], 10);
        if (startColumn < 1 || (endLine === startLine && endColumn < startColumn)) {
          startColumn = undefined;
          endColumn = undefined;
        }
      }
    }
  } else {
    const colonMatch = /:(\d+)(?:-(\d+))?$/.exec(pathPart);
    if (colonMatch) {
      pathPart = pathPart.slice(0, colonMatch.index);
      startLine = Number.parseInt(colonMatch[1], 10);
      endLine = colonMatch[2] ? Number.parseInt(colonMatch[2], 10) : startLine;
    }
  }

  if (!pathPart) return null;
  // Don't hijack SPA session links like `/s/<id>`.
  if (pathPart === "/" || pathPart.startsWith("/s/")) return null;

  return {
    path: pathPart,
    ...(startLine !== undefined ? { startLine } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(startColumn !== undefined && endColumn !== undefined ? { startColumn, endColumn } : {}),
  };
}

/** Parse a `lines` or `highlight` prop like `"10-25"` or `"42"` into `{ startLine, endLine }`. */
export function parseLineRange(spec: string | number | undefined): {
  startLine?: number;
  endLine?: number;
} {
  if (spec === undefined) return {};
  if (typeof spec === "number" && Number.isFinite(spec) && spec > 0) {
    return { startLine: spec, endLine: spec };
  }
  const text = String(spec).trim();
  const match = /^L?(\d+)(?:\s*[-–:]\s*L?(\d+))?$/i.exec(text);
  if (!match) return {};
  const startLine = Number.parseInt(match[1], 10);
  const endLine = match[2] ? Number.parseInt(match[2], 10) : startLine;
  return { startLine, endLine: Math.max(startLine, endLine) };
}

/**
 * Resolve a link found inside the host file at `fromFile` (an absolute path) the way Markdown
 * readers do: relative paths start from that file's directory; absolute, `~`, and `file:` paths
 * stay as they are.
 */
export function resolveLinkFromFile(target: FileTarget, fromFile: string): FileTarget {
  const { path } = target;
  if (path.startsWith("/") || path.startsWith("~") || /^file:/i.test(path)) return target;
  const dir = fromFile.slice(0, fromFile.lastIndexOf("/") + 1);
  return { ...target, path: `${dir}${path.replace(/^\.\//, "")}` };
}
