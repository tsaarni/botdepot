/** `/api/*` HTTP REST payloads shared by the server, browser UI, CLI, and MCP handlers. */
import type { HostDirEntry, HostRevision } from "./ws-host.ts";
import type { CompiledBlock, EarlierConversation, UiSettings } from "./ws-ui.ts";

/**
 * The URL serving a workspace file's bytes, as an image or media source; with `rev`, the bytes
 * as they are at that git commit.
 */
export function sessionFileUrl(sessionId: string, filePath: string, rev?: string): string {
  const base = `/api/sessions/${encodeURIComponent(sessionId)}/file/raw?path=${encodeURIComponent(filePath)}`;
  return rev ? `${base}&rev=${encodeURIComponent(rev)}` : base;
}

/** What a piece of code is, which decides its color in the theme. */
export const codeKinds = [
  "text",
  "comment",
  "keyword",
  "string",
  "function",
  "constant",
  "type",
  "tag",
] as const;
export type CodeKind = (typeof codeKinds)[number];

export interface HighlightToken {
  content: string;
  /** Missing in text that is not highlighted, which has the color of the text around it. */
  kind?: CodeKind;
  /** Bits: 1 for italic, 2 for bold. */
  fontStyle?: number;
  /**
   * In an added or removed line of a diff: the text is also in the line this one replaced, or was
   * replaced by. A line without such tokens is new, removed, or rewritten as a whole.
   */
  kept?: true;
}

export interface HighlightedLine {
  /**
   * 1-based line number. In a diff view it is the newer side's, or the older side's when the file
   * was deleted; a removed line shown between newer lines has 0, since it has no number there.
   */
  lineNumber: number;
  tokens: HighlightToken[];
  /** In a diff view: the line was added, or removed. */
  change?: "add" | "remove";
  /** In a diff view: a removed line's number in the older side. */
  oldLineNumber?: number;
}

/** What a diff view compares, as `?diff=` names it. */
export interface FileDiff {
  /** The comparison as the link wrote it: `main...f7b263a`, `main..f7b263a`, or `main`. */
  spec: string;
  /** The older side: the merge base of the two for `A...B`, else `A`. */
  base: HostRevision;
  /** The newer side; unset when it is the file on disk. */
  head?: HostRevision;
  /** Whether `base` is the merge base of the two revisions (`A...B`). */
  mergeBase: boolean;
  status: "modified" | "added" | "deleted" | "unchanged";
  additions: number;
  deletions: number;
}

export interface DiffLine {
  type: "context" | "add" | "remove";
  /** The line's number on each side that has it; both are missing in a hunk without `range`. */
  oldLine?: number;
  newLine?: number;
  tokens: HighlightToken[];
}

export interface DiffHunk {
  /** Where the lines are in the file; missing when a diff does not say. */
  range?: { oldStart: number; oldLines: number; newStart: number; newLines: number };
  lines: DiffLine[];
}

/** The changed lines of one file with syntax colors, a few unchanged lines around them included. */
export interface HighlightedDiff {
  /** Empty when a diff does not name the file. */
  path: string;
  language: string;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  isNewFile: boolean;
}

/**
 * A file view; `revision` is set when it shows the file at a git commit instead of on disk, and
 * `diff` when it shows changes, as a `code` view whose lines carry `change`.
 */
export type FileViewResponse = { revision?: HostRevision; diff?: FileDiff } & (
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
      files: HighlightedDiff[];
    }
  | {
      kind: "html";
      path: string;
      displayPath: string;
      /** The page's source; unset when it is too large to show as text. */
      lines?: HighlightedLine[];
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
      /** A file that cannot be shown: binary, or too large. */
      kind: "binary";
      path: string;
      displayPath: string;
      mimeType: string;
      size: number;
      /** Where to download it; unset when it is too large for that too. */
      rawUrl?: string;
      /** Why a file that is too large is not shown, for the reader; unset for a binary file. */
      reason?: string;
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

/** What a search found the text in: a prompt, a reply, a shell command, or the path of an edited file. */
export type SearchKind = "prompt" | "reply" | "command" | "file";

/** A timeline item with all the words of a search. */
export interface SearchHit {
  itemId: string;
  kind: SearchKind;
  /** The text around the match, on one line, with "…" where it is cut. */
  snippet: string;
  timestamp: number;
}

/** The hits in one conversation, the newest first. */
export interface SearchGroup {
  sessionId: string;
  sessionTitle: string;
  /** The conversation from before `/clear` that has them; missing for the current one. */
  earlier?: EarlierConversation;
  hits: SearchHit[];
  /** How many there are; `hits` has at most 10 of them. */
  total: number;
}

/** `GET /api/search`: the conversations with hits, by session, the last active one first. */
export interface SearchResponse {
  groups: SearchGroup[];
}
