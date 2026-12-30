/**
 * Pure parsers for host file links (`file://`, workspace paths, `#L10-L25`, `#L6C24-L6C44`,
 * `?rev=<commit>`, `?diff=<base>...<head>`) and excerpt line ranges.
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

/** A walkthrough stop's place in a file, shown with its list item's number in the file viewer. */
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
  /** A heading's slug, a figure's id, or `figure--element` to show in a rendered document. */
  anchor?: string;
  /** Text to find in a rendered document, on or after the source line `line`. */
  find?: { text: string; line: number };
  /** How the reader left this place in the file viewer, to come back to. */
  left?: { scrollTop: number; mode: "preview" | "source" };
  /** Numbered places in this file from the reply the file was opened from. */
  marks?: FileMark[];
  /** Session whose host/cwd owns this file (set when opening a file from a teammate's message). */
  sessionId?: string;
  /** A file artifact whose stored copy to show; `path` is then its file name. */
  artifactId?: string;
  /** Show the file as it is at this git revision (commit, branch, tag) instead of on disk. */
  rev?: string;
  /**
   * Show the file's changes instead: `A...B` from where the branches split (as a pull request
   * shows them), `A..B` between the two, or `A` to the file on disk. Lines are the newer side's.
   */
  diff?: string;
  /** Known to be a folder; a link to one does not say so. */
  folder?: boolean;
}

/** Whether two targets name the same file: same path, revision or diff, artifact, and session. */
export function sameFile(a: FileTarget, b: FileTarget): boolean {
  return (
    a.path === b.path &&
    a.rev === b.rev &&
    a.diff === b.diff &&
    a.artifactId === b.artifactId &&
    a.sessionId === b.sessionId
  );
}

/** A link's query (`rev=main`), when it is only `key=value` pairs; values decode without `+` as space. */
function parseLinkQuery(query: string): Map<string, string> | null {
  if (!/^[a-z]+=[^&=]*(?:&[a-z]+=[^&=]*)*$/i.test(query)) return null;
  const params = new Map<string, string>();
  for (const pair of query.split("&")) {
    const eq = pair.indexOf("=");
    try {
      params.set(pair.slice(0, eq).toLowerCase(), decodeURIComponent(pair.slice(eq + 1)));
    } catch {
      return null;
    }
  }
  return params;
}

/** `path` without percent-encoding; a `file:` URL is decoded by the host, and a stray `%` stays. */
function decodePath(path: string): string {
  if (/^file:/i.test(path)) return path;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Parse a Markdown link href into a host `FileTarget` when it refers to a local/host file
 * (`file:///path#L10-L25`, `/abs/path`, `~/file`, or relative `src/foo.ts#L12`), returning
 * `null` for web/anchor URLs (`http:`, `https:`, `mailto:`, `#section`). GitHub's character
 * form `#L6C24-L6C44` also sets the columns; columns on only one end are ignored. Any other `#hash`
 * sets `anchor`. Percent-encoding in the path is decoded, as in `a%20b.png`. A query of `key=value`
 * pairs before the `#` is dropped from the path; `rev=<revision>` sets `rev` and
 * `diff=<range>` sets `diff`.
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
  let anchor: string | undefined;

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
    } else if (hash) {
      anchor = hash;
    }
  }

  let rev: string | undefined;
  let diff: string | undefined;
  const queryIdx = pathPart.indexOf("?");
  const params = queryIdx >= 0 ? parseLinkQuery(pathPart.slice(queryIdx + 1)) : null;
  if (params) {
    pathPart = pathPart.slice(0, queryIdx);
    rev = params.get("rev") || undefined;
    diff = params.get("diff") || undefined;
  }

  if (hashIdx < 0) {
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
    path: decodePath(pathPart),
    ...(startLine !== undefined ? { startLine } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(startColumn !== undefined && endColumn !== undefined ? { startColumn, endColumn } : {}),
    ...(anchor ? { anchor } : {}),
    ...(rev ? { rev } : {}),
    ...(diff ? { diff } : {}),
  };
}

/** The key of the file a target shows: its path with its revision or diff, as a link writes it. */
export function fileKey(target: FileTarget): string {
  if (target.artifactId) return target.artifactId;
  if (target.diff) return `${target.path}?diff=${target.diff}`;
  return target.rev ? `${target.path}?rev=${target.rev}` : target.path;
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
 * stay as they are. A relative link in a file shown at the revision `fromRev` stays at that
 * revision unless it names its own.
 */
export function resolveLinkFromFile(
  target: FileTarget,
  fromFile: string,
  fromRev?: string,
): FileTarget {
  const { path } = target;
  if (path.startsWith("/") || path.startsWith("~") || /^file:/i.test(path)) return target;
  const dir = fromFile.slice(0, fromFile.lastIndexOf("/") + 1);
  return {
    ...target,
    path: `${dir}${path.replace(/^\.\//, "")}`,
    ...(fromRev && !target.rev ? { rev: fromRev } : {}),
  };
}
