/** `/api/*` HTTP REST payloads shared by the server, browser UI, CLI, and MCP handlers. */
import type { HostDirEntry, HostRevision } from "./ws-host.ts";
import type { CompiledBlock, UiSettings } from "./ws-ui.ts";

/**
 * The URL serving a workspace file's bytes, as an image or media source; with `rev`, the bytes
 * as they are at that git commit.
 */
export function sessionFileUrl(sessionId: string, filePath: string, rev?: string): string {
  const base = `/api/sessions/${encodeURIComponent(sessionId)}/file/raw?path=${encodeURIComponent(filePath)}`;
  return rev ? `${base}&rev=${encodeURIComponent(rev)}` : base;
}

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

/** A file view; `revision` is set when it shows the file at a git commit instead of on disk. */
export type FileViewResponse = { revision?: HostRevision } & (
  | {
      kind: "code";
      path: string;
      displayPath: string;
      language: string;
      totalLines: number;
      startLine: number;
      endLine: number;
      lines: HighlightedLine[];
      raw?: string;
    }
  | {
      kind: "markdown";
      path: string;
      displayPath: string;
      totalLines: number;
      lines: HighlightedLine[];
      compiledBlocks: CompiledBlock[];
    }
  | {
      /** A unified diff or git patch, previewed as one diff per changed file. */
      kind: "patch";
      path: string;
      displayPath: string;
      totalLines: number;
      lines: HighlightedLine[];
      files: HighlightedDiffResponse[];
    }
  | {
      kind: "html";
      path: string;
      displayPath: string;
      totalLines: number;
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
    }
);

interface ToolParamDescriptor {
  name: string;
  required: boolean;
  description?: string;
  enum?: string[];
}

export interface ToolDescriptor {
  name: string;
  title: string;
  description: string;
  params: ToolParamDescriptor[];
}

/** `GET /api/tools` */
export interface ToolListResponse {
  tools: ToolDescriptor[];
}

/** `POST /api/tools/:name` */
export interface ToolCallResponse {
  text: string;
  isError?: boolean;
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
  /** Prompts sent to agents. `additions` is the user's own text, sent after BotDepot's instructions. */
  prompts: { instructions: { enabled: boolean; additions?: string } };
  /** How agents reach BotDepot's tools: MCP, or `botdepot` commands in their shell. */
  tools: "mcp" | "cli";
  /** The web UI can start configured agents on the server host. */
  launch: boolean;
  /** How the web UI looks and behaves, the same for every browser. */
  ui: UiSettings;
  /**
   * Team chat limits per host chat since the user's last prompt there: agent-waking posts and
   * wall-clock minutes. `0` turns a limit off.
   */
  teamChat: { posts: number; minutes: number };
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
  /** BotDepot's instructions as each tool channel sends them, before the user's additions. */
  builtinInstructions: Record<Settings["tools"], string>;
  /** The saved listener or auth settings differ from the ones the server started with. */
  restartNeeded: boolean;
}
