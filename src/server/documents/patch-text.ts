/** Reads the text of patches: complete ones, and the short diffs agents write in `diff` code blocks. */
import { parsePatch } from "diff";

/** Lines git writes around the file names, which are not lines of the file. */
const GIT_HEADER = /^(diff --git |index [0-9a-f]+\.\.|(new|deleted) file mode |(old|new) mode )/;

/** Lines of one place in a file, each with its sign, and where they start in the old and new file. */
export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** The changes to one file. */
export interface PatchFile {
  /** Without git's `a/` or `b/` prefix; empty when the patch does not name the file. */
  path: string;
  isNewFile: boolean;
  /** Whether the hunks say where they are in the file. If not, they count from line 1. */
  numbered: boolean;
  hunks: PatchHunk[];
}

/**
 * The changed files of a unified diff or git patch, without files that have no hunks, such as
 * renamed ones. Empty when the text is not a valid patch.
 */
export function parsePatchFiles(text: string): PatchFile[] {
  let parsed: ReturnType<typeof parsePatch>;
  try {
    parsed = parsePatch(text.replace(/\r\n/g, "\n"));
  } catch {
    return [];
  }
  // `@@ ... @@` parses, with NaN for the line numbers.
  const starts = parsed.flatMap((file) => file.hunks.flatMap((h) => [h.oldStart, h.newStart]));
  if (!starts.every(Number.isInteger)) return [];
  return parsed
    .filter((file) => file.hunks.length > 0)
    .map((file) => ({
      ...namesOf(file.oldFileName, file.newFileName),
      numbered: true,
      hunks: file.hunks,
    }));
}

/**
 * The changed files of a `diff` code block. A block that is not a complete patch, such as one
 * without `@@` lines or with wrong line counts, gives files that are not numbered. Empty when no
 * line is added or removed.
 */
export function parseDiffBlock(text: string): PatchFile[] {
  const short = parseShortDiff(text);
  if (countChanges(short) === 0) return [];
  const complete = parsePatchFiles(text);
  // The complete reading drops changes outside hunks.
  return countChanges(complete) === countChanges(short) ? complete : short;
}

/** Reads every line by its sign alone; a line without a sign, such as `...`, is context. */
function parseShortDiff(text: string): PatchFile[] {
  const rows = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const files: PatchFile[] = [];
  const addFile = (oldName?: string, newName?: string) => {
    const lines: string[] = [];
    const hunk = { oldStart: 1, oldLines: 0, newStart: 1, newLines: 0, lines };
    files.push({ ...namesOf(oldName, newName), numbered: false, hunks: [hunk] });
    return lines;
  };
  let lines: string[] | undefined;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    // Only the pair is a file header: a removed `-- comment` also reads `--- comment`.
    if (row.startsWith("--- ") && rows[i + 1]?.startsWith("+++ ")) {
      lines = addFile(fileNameIn(row), fileNameIn(rows[i + 1]));
      i++;
    } else if (!GIT_HEADER.test(row)) {
      lines ??= addFile();
      lines.push(/^([-+ ]|\\ No newline)/.test(row) ? row : ` ${row}`);
    }
  }
  return files.filter((file) => file.hunks[0].lines.length > 0);
}

/** The name in a `--- ` or `+++ ` line, without the timestamp some tools add after a tab. */
function fileNameIn(row: string): string {
  return row.slice(4).split("\t")[0].trim();
}

function namesOf(oldName?: string, newName?: string): Pick<PatchFile, "path" | "isNewFile"> {
  const name = newName && newName !== "/dev/null" ? newName : oldName;
  return {
    path: name && name !== "/dev/null" ? name.replace(/^[ab]\//, "") : "",
    isNewFile: oldName === "/dev/null",
  };
}

function countChanges(files: PatchFile[]): number {
  const lines = files.flatMap((file) => file.hunks.flatMap((hunk) => hunk.lines));
  return lines.filter((line) => line[0] === "+" || line[0] === "-").length;
}
