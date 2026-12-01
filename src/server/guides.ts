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
    "Read guide `mdx` for rich response components (`<Excerpt>`, `<FileTree>`, `<Columns>`, alerts) and in-session `#heading` / `#diagram--element` links.",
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

export function getGuide(topic: string): GuideDocument | null {
  const normalized = topic.trim().toLowerCase();
  return GUIDES.find((g) => g.topic === normalized) ?? null;
}
