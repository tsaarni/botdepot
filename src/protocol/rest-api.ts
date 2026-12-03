/** `/api/*` HTTP REST payloads shared by the server, browser UI, CLI, and MCP handlers. */
import type { HostDirEntry } from "./ws-host.ts";
import type {
  ArtifactDiagnostic,
  ArtifactKind,
  CompiledBlock,
  SourceArtifactKind,
  UiSettings,
} from "./ws-ui.ts";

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
      kind: "html";
      path: string;
      displayPath: string;
      totalLines: number;
      truncated: boolean;
      lines: HighlightedLine[];
      rawUrl: string;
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

/**
 * `PUT /api/sessions/<sessionId>/artifacts/<id>` body: source text to compile as `kind`, or a file
 * path on the session's host whose kind the server detects.
 */
export type SubmitArtifactRequest =
  | { kind: SourceArtifactKind; source: string; caption?: string }
  | { path: string; caption?: string };

export interface SubmitArtifactResult {
  ok: boolean;
  /** The artifact's kind after this submit; absent when a file could not be read. */
  kind?: ArtifactKind;
  rev: number;
  diagnostics: ArtifactDiagnostic[];
  /** The Markdown that shows the artifact in a reply. */
  reference?: string;
}

/** `GET /api/dirs?path=<dir>`: the subdirectories of a server-host directory, for launch completion. */
export interface DirListResponse {
  /** The listed directory, as asked (absolute, or `~`-relative). */
  path: string;
  /** Subdirectory names, hidden ones included, sorted. */
  names: string[];
}

/** One `config.yaml` `agents.<id>` entry as the settings page edits it; unset fields are absent. */
export interface AgentSettings {
  /** The `agents.<id>` key. */
  id: string;
  name?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

/** The `config.yaml` settings the settings page edits, as written in the file. */
export interface Settings {
  /** In file order; the first is preselected in the launch form. */
  agents: AgentSettings[];
  /** Prompts sent to agents. `template` is the user's own instructions, replacing BotDepot's. */
  prompts: { instructions: { enabled: boolean; template?: string } };
  /** How agents reach BotDepot's tools: MCP, or `botdepot` commands in their shell. */
  tools: "mcp" | "cli";
  /** The web UI can start configured agents on the server host. */
  launch: boolean;
  /** How the web UI looks and behaves, the same for every browser. */
  ui: UiSettings;
  listen: {
    address?: string;
    tlsCert?: string;
    tlsKey?: string;
    /** Plain HTTP without TLS. */
    insecure: boolean;
  };
  authToken?: string;
}

/** A built-in agent: the values an `agents.<id>` entry with its id falls back to. */
export interface BuiltinAgentInfo {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** `GET /api/settings`, and `PUT /api/settings` with a `Settings` body. */
export interface SettingsResponse {
  settings: Settings;
  builtinAgents: BuiltinAgentInfo[];
  /** `config.yaml`, with the home directory as `~`. */
  displayPath: string;
  /** BotDepot's instructions template, the starting point for the user's own. */
  defaultInstructions: string;
  /** The saved listener or auth settings differ from the ones the server started with. */
  restartNeeded: boolean;
}
