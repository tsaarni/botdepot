/** Shared server-side Shiki highlighter (dual-theme structured tokens) and unified diff builder. */
import path from "node:path";
import { structuredPatch } from "diff";
import {
  type BundledLanguage,
  bundledLanguages,
  createHighlighter,
  createJavaScriptRegexEngine,
  type Highlighter,
} from "shiki";
import type {
  DiffHunk,
  DiffLine,
  HighlightedDiffResponse,
  HighlightedLine,
  HighlightToken,
} from "../protocol/rest-api.ts";

const DARK_THEME = "github-dark-default";
const LIGHT_THEME = "github-light-default";
const MAX_HIGHLIGHT_BYTES = 512 * 1024;
const MAX_HIGHLIGHT_LINES = 5000;
const MAX_DIFF_HIGHLIGHT_LINES = 2000;

let highlighterPromise: Promise<Highlighter> | null = null;
const loadedLangs = new Set<string>(["text"]);
const failedLangs = new Set<string>();

function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: [DARK_THEME, LIGHT_THEME],
      langs: [],
      // Remove `engine` to switch to Shiki's default Oniguruma WASM engine for 100% TextMate grammar fidelity.
      engine: createJavaScriptRegexEngine({ forgiving: true }),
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

export function normalizeLanguage(raw?: string): string {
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

export interface HighlightCodeOptions {
  /** 1-based inclusive start line (for excerpts). */
  startLine?: number;
  /** 1-based inclusive end line (for excerpts). */
  endLine?: number;
  /** Maximum lines to return when reading a full file. */
  maxLines?: number;
}

export interface HighlightCodeResult {
  language: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
  lines: HighlightedLine[];
  sliceText: string;
}

export async function highlightCodeLines(
  code: string,
  requestedLang: string,
  opts: HighlightCodeOptions = {},
): Promise<HighlightCodeResult> {
  const allLines = splitLines(code);
  const totalLines = allLines.length;
  const maxLines = opts.maxLines ?? MAX_HIGHLIGHT_LINES;

  const startLine = Math.max(1, Math.min(opts.startLine ?? 1, Math.max(1, totalLines)));
  const requestedEnd = opts.endLine ?? totalLines;
  const cappedEnd = Math.min(totalLines, requestedEnd, startLine + maxLines - 1);
  const truncated = cappedEnd < Math.min(totalLines, requestedEnd);

  const selected = totalLines === 0 ? [] : allLines.slice(startLine - 1, cappedEnd);
  const sliceText = selected.join("\n");
  const lang = await ensureLanguage(requestedLang);

  // Highlight the full text when small enough so multi-line comments/strings stay accurate in excerpts.
  const canHighlightFull =
    lang !== "text" && code.length <= MAX_HIGHLIGHT_BYTES && totalLines <= MAX_HIGHLIGHT_LINES;

  let tokenLines: HighlightToken[][];
  if (selected.length === 0) {
    tokenLines = [];
  } else if (canHighlightFull) {
    const highlighter = await getHighlighter();
    const fullTokens = extractShikiLines(allLines.join("\n"), highlighter, lang);
    tokenLines = fullTokens.slice(startLine - 1, cappedEnd);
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
    truncated,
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

  let additions = 0;
  let deletions = 0;

  const hunks: DiffHunk[] = patch.hunks.map((h) => {
    let oldLine = h.oldStart;
    let newLine = h.newStart;
    const lines: DiffLine[] = [];

    for (const raw of h.lines) {
      if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
      const prefix = raw[0];
      const text = raw.slice(1);
      if (prefix === "+") {
        additions += 1;
        lines.push({
          type: "add",
          newLine,
          tokens: newTokens?.[newLine - 1] ?? plainTokens(text),
        });
        newLine += 1;
      } else if (prefix === "-") {
        deletions += 1;
        lines.push({
          type: "remove",
          oldLine,
          tokens: oldTokens?.[oldLine - 1] ?? plainTokens(text),
        });
        oldLine += 1;
      } else {
        lines.push({
          type: "context",
          oldLine,
          newLine,
          tokens: newTokens?.[newLine - 1] ?? oldTokens?.[oldLine - 1] ?? plainTokens(text),
        });
        oldLine += 1;
        newLine += 1;
      }
    }

    return {
      oldStart: h.oldStart,
      oldLines: h.oldLines,
      newStart: h.newStart,
      newLines: h.newLines,
      lines,
    };
  });

  return {
    path: filePath,
    language: lang,
    additions,
    deletions,
    hunks,
    isNewFile,
  };
}
