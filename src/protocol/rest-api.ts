/** `/api/*` HTTP REST payloads shared by the server, browser UI, CLI, and MCP handlers. */
import type { HostDirEntry } from "./ws-host.ts";
import type { ArtifactDiagnostic, CompiledBlock } from "./ws-ui.ts";

export interface HighlightToken {
  content: string;
  dark?: string;
  light?: string;
  fontStyle?: number;
}

export interface HighlightedLine {
  lineNumber: number;
  tokens: HighlightToken[];
}

export interface DiffLine {
  type: "context" | "add" | "remove";
  oldLine?: number;
  newLine?: number;
  tokens: HighlightToken[];
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface HighlightedDiffResponse {
  path: string;
  language: string;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  isNewFile: boolean;
}

export type FileViewResponse =
  | {
      kind: "code";
      path: string;
      displayPath: string;
      language: string;
      totalLines: number;
      startLine: number;
      endLine: number;
      truncated: boolean;
      lines: HighlightedLine[];
      raw?: string;
    }
  | {
      kind: "markdown";
      path: string;
      displayPath: string;
      totalLines: number;
      truncated: boolean;
      lines: HighlightedLine[];
      compiledBlocks: CompiledBlock[];
    }
  | {
      kind: "image" | "pdf" | "media";
      path: string;
      displayPath: string;
      mimeType: string;
      size: number;
      rawUrl: string;
    }
  | {
      kind: "directory";
      path: string;
      displayPath: string;
      entries: HostDirEntry[];
    }
  | {
      kind: "binary";
      path: string;
      displayPath: string;
      mimeType: string;
      size: number;
      rawUrl: string;
    };

export interface SubmitArtifactResult {
  ok: boolean;
  rev: number;
  diagnostics: ArtifactDiagnostic[];
  reference?: string;
}

/** `GET /api/dirs?path=<dir>`: the subdirectories of a server-host directory, for launch completion. */
export interface DirListResponse {
  /** The listed directory, as asked (absolute, or `~`-relative). */
  path: string;
  /** Subdirectory names, hidden ones included, sorted. */
  names: string[];
}
