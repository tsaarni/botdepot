/** Shared server-side Shiki highlighter (dual-theme structured tokens) and unified diff builder. */
import path from "node:path";
import { parsePatch, structuredPatch } from "diff";
import {
  type BundledLanguage,
  bundledLanguages,
  createHighlighter,
  createOnigurumaEngine,
  type Highlighter,
} from "shiki";
import type {
  DiffHunk,
  DiffLine,
  HighlightedDiffResponse,
  HighlightedLine,
  HighlightToken,
} from "../../protocol/rest-api.ts";
import { markInlineChanges } from "./inline-diff.ts";

const DARK_THEME = "github-dark-default";
const LIGHT_THEME = "github-light-default";
const MAX_HIGHLIGHT_BYTES = 512 * 1024;
const MAX_DIFF_HIGHLIGHT_LINES = 2000;

let highlighterPromise: Promise<Highlighter> | null = null;
const loadedLangs = new Set<string>(["text"]);
const failedLangs = new Set<string>();

function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: [DARK_THEME, LIGHT_THEME],
      langs: [],
      // Oniguruma, since the JavaScript regex engine can backtrack for minutes on some grammars
      // and block the event loop (Go grammar on a struct with a long regex in a comment).
      engine: createOnigurumaEngine(import("shiki/wasm")),
    });
  }
  return highlighterPromise;
}

const EXT_TO_LANG: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "jsx",
  ".json": "json",
  ".jsonc": "jsonc",
  ".md": "markdown",
  ".mdx": "mdx",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".html": "html",
  ".htm": "html",
  ".xml": "xml",
  ".svg": "xml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".ini": "ini",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".fish": "fish",
  ".py": "python",
  ".rs": "rust",
  ".go": "go",
  ".java": "java",
  ".kt": "kotlin",
  ".swift": "swift",
  ".rb": "ruby",
  ".php": "php",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".sql": "sql",
  ".graphql": "graphql",
  ".gql": "graphql",
  ".proto": "proto",
  ".dockerfile": "dockerfile",
  ".diff": "diff",
  ".patch": "diff",
  ".lua": "lua",
  ".zig": "zig",
  ".nix": "nix",
  ".tf": "hcl",
  ".hcl": "hcl",
  ".vue": "vue",
  ".svelte": "svelte",
  ".env": "dotenv",
};

const BASENAME_TO_LANG: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  justfile: "just",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".profile": "bash",
  ".gitignore": "gitignore",
  ".dockerignore": "gitignore",
  ".env": "dotenv",
};

const LANG_ALIASES: Record<string, string> = {
  ts: "typescript",
  js: "javascript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  plaintext: "text",
  plain: "text",
  txt: "text",
};

function normalizeLanguage(raw?: string): string {
  if (!raw) return "text";
  const lower = raw.trim().toLowerCase();
  return LANG_ALIASES[lower] ?? lower;
}

export function detectLanguage(filePath: string): string {
  const base = path.basename(filePath).toLowerCase();
  if (BASENAME_TO_LANG[base]) return BASENAME_TO_LANG[base];
  if (base.startsWith(".env.")) return "dotenv";
  const ext = path.extname(base);
  return EXT_TO_LANG[ext] ?? "text";
}

async function ensureLanguage(lang: string): Promise<string> {
  const normalized = normalizeLanguage(lang);
  if (normalized === "text" || failedLangs.has(normalized)) return "text";
  if (loadedLangs.has(normalized)) return normalized;
  if (!(normalized in bundledLanguages)) {
    failedLangs.add(normalized);
    return "text";
  }
  try {
    const highlighter = await getHighlighter();
    await highlighter.loadLanguage(normalized as BundledLanguage);
    loadedLangs.add(normalized);
    return normalized;
  } catch {
    failedLangs.add(normalized);
    return "text";
  }
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  // Drop a single trailing empty line produced by POSIX trailing newline.
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function plainTokens(line: string): HighlightToken[] {
  return line ? [{ content: line }] : [];
}

function extractShikiLines(
  code: string,
  highlighter: Highlighter,
  lang: string,
): HighlightToken[][] {
  const res = highlighter.codeToTokens(code, {
    lang: lang as BundledLanguage,
    themes: { dark: DARK_THEME, light: LIGHT_THEME },
    defaultColor: false,
  });
  return res.tokens.map((line) =>
    line.map((tok) => {
      const style = tok.htmlStyle as Record<string, string> | undefined;
      return {
        content: tok.content,
        ...(style?.["--shiki-dark"] ? { dark: style["--shiki-dark"] } : {}),
        ...(style?.["--shiki-light"] ? { light: style["--shiki-light"] } : {}),
        ...(tok.fontStyle ? { fontStyle: tok.fontStyle } : {}),
      };
    }),
  );
}

interface HighlightCodeOptions {
  /** 1-based inclusive start line (for excerpts). */
  startLine?: number;
  /** 1-based inclusive end line (for excerpts). */
  endLine?: number;
}

interface HighlightCodeResult {
  language: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  lines: HighlightedLine[];
  sliceText: string;
}

/**
 * Highlighted lines of `code`, or of lines `startLine`..`endLine` of it. Text over
 * `MAX_HIGHLIGHT_BYTES` comes back as plain tokens.
 */
export async function highlightCodeLines(
  code: string,
  requestedLang: string,
  opts: HighlightCodeOptions = {},
): Promise<HighlightCodeResult> {
  const allLines = splitLines(code);
  const totalLines = allLines.length;

  const startLine = Math.max(1, Math.min(opts.startLine ?? 1, Math.max(1, totalLines)));
  const endLine = Math.min(totalLines, opts.endLine ?? totalLines);

  const selected = totalLines === 0 ? [] : allLines.slice(startLine - 1, endLine);
  const sliceText = selected.join("\n");
  const lang = await ensureLanguage(requestedLang);

  // Highlight the full text when small enough so multi-line comments/strings stay accurate in excerpts.
  const canHighlightFull = lang !== "text" && code.length <= MAX_HIGHLIGHT_BYTES;

  let tokenLines: HighlightToken[][];
  if (selected.length === 0) {
    tokenLines = [];
  } else if (canHighlightFull) {
    const highlighter = await getHighlighter();
    const fullTokens = extractShikiLines(allLines.join("\n"), highlighter, lang);
    tokenLines = fullTokens.slice(startLine - 1, endLine);
  } else if (lang !== "text" && sliceText.length <= MAX_HIGHLIGHT_BYTES) {
    const highlighter = await getHighlighter();
    tokenLines = extractShikiLines(sliceText, highlighter, lang);
  } else {
    tokenLines = selected.map(plainTokens);
  }

  const lines: HighlightedLine[] = selected.map((rawLine, idx) => ({
    lineNumber: startLine + idx,
    tokens: tokenLines[idx] ?? plainTokens(rawLine),
  }));

  return {
    language: lang,
    totalLines,
    startLine,
    endLine: selected.length === 0 ? startLine : startLine + selected.length - 1,
    lines,
    sliceText,
  };
}

/** Compute a unified diff with Shiki syntax highlighting on both old and new lines. */
export async function computeHighlightedDiff(
  filePath: string,
  oldText: string | null | undefined,
  newText: string,
): Promise<HighlightedDiffResponse> {
  const isNewFile = oldText === null || oldText === undefined;
  const oldStr = (oldText ?? "").replace(/\r\n/g, "\n");
  const newStr = newText.replace(/\r\n/g, "\n");
  const lang = await ensureLanguage(detectLanguage(filePath));

  const patch = structuredPatch(filePath, filePath, oldStr, newStr, "", "", { context: 3 });

  const oldLineCount = splitLines(oldStr).length;
  const newLineCount = splitLines(newStr).length;
  const canHighlight =
    lang !== "text" &&
    oldStr.length <= MAX_HIGHLIGHT_BYTES &&
    newStr.length <= MAX_HIGHLIGHT_BYTES &&
    oldLineCount <= MAX_DIFF_HIGHLIGHT_LINES &&
    newLineCount <= MAX_DIFF_HIGHLIGHT_LINES;

  let oldTokens: HighlightToken[][] | null = null;
  let newTokens: HighlightToken[][] | null = null;
  if (canHighlight) {
    const highlighter = await getHighlighter();
    if (oldStr.length > 0) oldTokens = extractShikiLines(oldStr, highlighter, lang);
    if (newStr.length > 0) newTokens = extractShikiLines(newStr, highlighter, lang);
  }

  const { hunks, additions, deletions } = buildDiffHunks(
    patch.hunks,
    (line) => oldTokens?.[line - 1],
    (line) => newTokens?.[line - 1],
  );

  return {
    path: filePath,
    language: lang,
    additions,
    deletions,
    hunks,
    isNewFile,
  };
}

/**
 * The whole file as a diff from `oldText` to `newText` (`null` for a missing side): every line of
 * the newer side numbered as there, added lines marked `add`, and removed lines marked `remove`
 * with line number 0 where they were. A deleted file shows the older side's lines, all removed,
 * numbered as there. Highlighted like `computeHighlightedDiff`.
 */
export async function highlightFileDiff(
  filePath: string,
  oldText: string | null,
  newText: string | null,
): Promise<{ lines: HighlightedLine[]; language: string; additions: number; deletions: number }> {
  const oldStr = (oldText ?? "").replace(/\r\n/g, "\n");
  const newStr = (newText ?? "").replace(/\r\n/g, "\n");
  const lang = await ensureLanguage(detectLanguage(filePath));
  const canHighlight =
    lang !== "text" &&
    oldStr.length <= MAX_HIGHLIGHT_BYTES &&
    newStr.length <= MAX_HIGHLIGHT_BYTES &&
    splitLines(oldStr).length <= MAX_DIFF_HIGHLIGHT_LINES &&
    splitLines(newStr).length <= MAX_DIFF_HIGHLIGHT_LINES;
  let oldTokens: HighlightToken[][] | null = null;
  let newTokens: HighlightToken[][] | null = null;
  if (canHighlight) {
    const highlighter = await getHighlighter();
    if (oldStr.length > 0) oldTokens = extractShikiLines(oldStr, highlighter, lang);
    if (newStr.length > 0) newTokens = extractShikiLines(newStr, highlighter, lang);
  }
  // Context as long as the file puts every line in one hunk.
  const context = splitLines(oldStr).length + splitLines(newStr).length;
  const patch = structuredPatch(filePath, filePath, oldStr, newStr, "", "", { context });
  const { hunks, additions, deletions } = buildDiffHunks(
    patch.hunks,
    (line) => oldTokens?.[line - 1],
    (line) => newTokens?.[line - 1],
  );
  const deleted = newText === null;
  const lines: HighlightedLine[] =
    hunks.length === 0
      ? splitLines(newStr).map((text, i) => ({
          lineNumber: i + 1,
          tokens: newTokens?.[i] ?? plainTokens(text),
        }))
      : hunks.flatMap((hunk) =>
          hunk.lines.map((line): HighlightedLine => {
            if (line.type === "add") {
              return { lineNumber: line.newLine ?? 0, tokens: line.tokens, change: "add" };
            }
            if (line.type === "remove") {
              return {
                lineNumber: deleted ? (line.oldLine ?? 0) : 0,
                tokens: line.tokens,
                change: "remove",
                ...(line.oldLine !== undefined ? { oldLineNumber: line.oldLine } : {}),
              };
            }
            return { lineNumber: line.newLine ?? 0, tokens: line.tokens };
          }),
        );
  return { lines, language: lang, additions, deletions };
}

interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** Turn unified-diff hunks into `DiffHunk`s, taking each line's tokens by its old or new line number. */
function buildDiffHunks(
  patchHunks: PatchHunk[],
  oldTokensAt: (line: number) => HighlightToken[] | undefined,
  newTokensAt: (line: number) => HighlightToken[] | undefined,
): { hunks: DiffHunk[]; additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  const hunks = patchHunks.map((h) => {
    let oldLine = h.oldStart;
    let newLine = h.newStart;
    const lines: DiffLine[] = [];
    for (const raw of h.lines) {
      if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
      const prefix = raw[0];
      const text = raw.slice(1);
      if (prefix === "+") {
        additions += 1;
        lines.push({ type: "add", newLine, tokens: newTokensAt(newLine) ?? plainTokens(text) });
        newLine += 1;
      } else if (prefix === "-") {
        deletions += 1;
        lines.push({ type: "remove", oldLine, tokens: oldTokensAt(oldLine) ?? plainTokens(text) });
        oldLine += 1;
      } else {
        lines.push({
          type: "context",
          oldLine,
          newLine,
          tokens: newTokensAt(newLine) ?? oldTokensAt(oldLine) ?? plainTokens(text),
        });
        oldLine += 1;
        newLine += 1;
      }
    }
    markInlineChanges(lines, (line) => (line.type === "context" ? undefined : line.type));
    return {
      oldStart: h.oldStart,
      oldLines: h.oldLines,
      newStart: h.newStart,
      newLines: h.newLines,
      lines,
    };
  });
  return { hunks, additions, deletions };
}

/** A patch file name without git's `a/` or `b/` prefix; `undefined` for `/dev/null`. */
function patchFileName(name: string | undefined): string | undefined {
  if (!name || name === "/dev/null") return undefined;
  return name.replace(/^[ab]\//, "");
}

/**
 * Parse a unified diff or git patch into one highlighted diff per changed file. Each side's lines
 * are highlighted hunk by hunk, since the rest of the file is unknown. Returns an empty list
 * when the text holds no hunks.
 */
export async function highlightPatch(text: string): Promise<HighlightedDiffResponse[]> {
  let parsed: ReturnType<typeof parsePatch>;
  try {
    parsed = parsePatch(text.replace(/\r\n/g, "\n"));
  } catch {
    return [];
  }
  const canHighlight = text.length <= MAX_HIGHLIGHT_BYTES;
  const highlighter = canHighlight ? await getHighlighter() : null;
  const files: HighlightedDiffResponse[] = [];
  for (const file of parsed) {
    if (file.hunks.length === 0) continue;
    const filePath = patchFileName(file.newFileName) ?? patchFileName(file.oldFileName) ?? "patch";
    const lang = await ensureLanguage(detectLanguage(filePath));
    const oldTokens = new Map<number, HighlightToken[]>();
    const newTokens = new Map<number, HighlightToken[]>();
    if (highlighter && lang !== "text") {
      for (const h of file.hunks) {
        const oldSide: string[] = [];
        const newSide: string[] = [];
        for (const raw of h.lines) {
          if (raw[0] === "-" || raw[0] === " ") oldSide.push(raw.slice(1));
          if (raw[0] === "+" || raw[0] === " ") newSide.push(raw.slice(1));
        }
        extractShikiLines(oldSide.join("\n"), highlighter, lang).forEach((tokens, i) => {
          oldTokens.set(h.oldStart + i, tokens);
        });
        extractShikiLines(newSide.join("\n"), highlighter, lang).forEach((tokens, i) => {
          newTokens.set(h.newStart + i, tokens);
        });
      }
    }
    const { hunks, additions, deletions } = buildDiffHunks(
      file.hunks,
      (line) => oldTokens.get(line),
      (line) => newTokens.get(line),
    );
    files.push({
      path: filePath,
      language: lang,
      additions,
      deletions,
      hunks,
      isNewFile: file.oldFileName === "/dev/null",
    });
  }
  return files;
}
