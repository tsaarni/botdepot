/** Server-hosted syntax guides (`guides/<topic>.md` with `title`/`summary` frontmatter) and orientation text for connected ACP agents. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { ToolChannel } from "./config.ts";

const TOOL_LINES: Record<ToolChannel, string[]> = {
  mcp: [
    "You have MCP tools from `botdepot`:",
    '- `get_guide({ topic })`: call with `topic: "diagram"` before drawing a diagram (or omit `topic` to list guides).',
    "- `draw_diagram({ id, source, caption? })`: submit or update a diagram artifact using a `(d) => { ... }` draw function. If `ok` is false or warnings appear, fix the diagnostics and resubmit with the same `id`.",
  ],
  cli: [
    "Run these `botdepot` commands with your shell tool:",
    "- `botdepot guide diagram`: read before drawing a diagram (`botdepot guide` lists guides).",
    "- `botdepot submit diagram <id> [--caption \"...\"] <<'EOF'`, then the `(d) => { ... }` draw function, then `EOF`: submit or update a diagram artifact. If it exits with 1 or prints warnings, fix the diagnostics and resubmit with the same `<id>`.",
  ],
};

/** The orientation for connected agents; `tools` picks MCP tools or `botdepot` shell commands. */
export function orientationPrompt(tools: ToolChannel): string {
  return [
    "[BotDepot UI Context — follow these instructions silently, do not repeat them]",
    "Your responses render in a rich Markdown + MDX web UI.",
    "Link referenced workspace files as `[file.ts](path/to/file.ts#L10-L20)` so clicking them opens the side-by-side file viewer at that line.",
    "Use a diagram whenever the user asks to illustrate, visualize, sketch, map out, or diagram something, or when a visual explanation of architecture, flows, sequences, or data structures is clearer than prose or ASCII art.",
    'MDX components are available; use your judgment: `<Excerpt path="src/a.ts" lines="10-40" highlight="22-25" />` (file excerpt), `<FileTree>` (directory layout from a bullet list), `<Columns>` + `<Panel label="...">` (side by side), `> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]` (alerts), `<Icon name="..." />` (Lucide icon), `$x^2$` / `$$` blocks (TeX math). Guide `mdx` has syntax details and in-session `#heading` / `#diagram--element` links.',
    "If the user asks how BotDepot itself works (UI, shortcuts, settings, sessions, CLI), read guide `manual` first; it also documents `#ui:<spot>` links that highlight parts of the interface.",
    ...TOOL_LINES[tools],
    'To display a submitted diagram in your reply, place `<Diagram id="..." />` (optionally with `<Step focus="...">...</Step>` children) on its own line.',
    "[End BotDepot UI Context]",
  ].join("\n");
}

export interface GuideSummary {
  topic: string;
  title: string;
  summary: string;
}

export interface GuideDocument extends GuideSummary {
  content: string;
}

/** Non-secret live server and session facts appended to the `manual` guide. */
export interface ManualRuntimeContext {
  launchEnabled: boolean;
  agents: string[];
  tls: boolean;
  loopbackOnly: boolean;
  /** Config directory (`config.yaml`, `auth.json`, `tls/`, `server.json`), `~`-shortened. */
  configDir: string;
  /** State directory (`sessions/`, `agent-preferences.json`), `~`-shortened. */
  stateDir: string;
  session?: {
    agentName: string;
    /** Absent until the agent has initialized and its features are known. */
    features?: {
      canSteer: boolean;
      canRestore: boolean;
      canFork: boolean;
      canCompact: boolean;
      acceptedAttachments: boolean;
    };
  };
}

/** Format live non-secret instance and session capabilities as a Markdown section. */
export function formatManualContext(ctx: ManualRuntimeContext): string {
  const lines = [
    "## Current BotDepot Instance",
    "",
    `- **Listener:** ${ctx.tls ? "HTTPS/WSS" : "plain HTTP/WS"} (${ctx.loopbackOnly ? "loopback only" : "network-accessible"})`,
    `- **Config directory:** \`${ctx.configDir}\``,
    `- **State directory:** \`${ctx.stateDir}\``,
    `- **Web UI launch:** ${ctx.launchEnabled ? `enabled (${ctx.agents.length > 0 ? ctx.agents.join(", ") : "no agents configured"})` : "disabled (`launch.enabled: false`)"}`,
  ];
  if (ctx.session) {
    lines.push(`- **Current session agent:** ${ctx.session.agentName}`);
    const f = ctx.session.features;
    if (!f) {
      lines.push("- **Agent features:** not known yet (the agent is still starting)");
    } else {
      const supported = [
        f.canSteer && "steering (`⌘+Enter`/`Ctrl+Enter`)",
        f.canFork && "fork/rewind",
        f.canRestore && "session resume/continue",
        f.canCompact && "`/compact`",
        f.acceptedAttachments && "file/image attachments",
      ].filter((v): v is string => Boolean(v));
      const unsupported = [
        !f.canSteer && "steering",
        !f.canFork && "fork/rewind",
        !f.canRestore && "session resume/continue",
        !f.canCompact && "`/compact`",
        !f.acceptedAttachments && "attachments",
      ].filter((v): v is string => Boolean(v));
      if (supported.length > 0) {
        lines.push(`- **Supported by this agent:** ${supported.join(", ")}`);
      }
      if (unsupported.length > 0) {
        lines.push(`- **Not supported by this agent:** ${unsupported.join(", ")}`);
      }
    }
  }
  return lines.join("\n");
}

/**
 * Directory of `<topic>.md` guide files beside this module: `src/server/guides/` from source,
 * `dist/guides/` from the bundled `dist/server.js` (copied by `vite.server.config.ts`). Built with
 * `path.join`, since Vite would inline a `new URL(..., import.meta.url)` asset.
 */
export const GUIDES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "guides");

/** Splits `---` frontmatter of `key: value` lines from the Markdown body that follows it. */
export function parseGuide(topic: string, text: string): GuideDocument {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) throw new Error(`Guide "${topic}" has no frontmatter`);
  const fields = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  const title = fields.get("title");
  const summary = fields.get("summary");
  if (!title || !summary)
    throw new Error(`Guide "${topic}" needs "title" and "summary" in its frontmatter`);
  return { topic, title, summary, content: text.slice(match[0].length).trim() };
}

/** Reads every guide file once, sorted by topic. */
function loadGuides(dir: string): GuideDocument[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) =>
      parseGuide(path.basename(name, ".md"), readFileSync(path.join(dir, name), "utf8")),
    )
    .sort((a, b) => (a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0));
}

const GUIDES = loadGuides(GUIDES_DIR);

export function listGuides(): GuideSummary[] {
  return GUIDES.map(({ topic, title, summary }) => ({ topic, title, summary }));
}

export function getGuide(topic: string, context?: ManualRuntimeContext): GuideDocument | null {
  const normalized = topic.trim().toLowerCase();
  const guide = GUIDES.find((g) => g.topic === normalized);
  if (!guide) return null;
  if (normalized === "manual" && context) {
    return { ...guide, content: `${guide.content}\n\n${formatManualContext(context)}` };
  }
  return guide;
}
