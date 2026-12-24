/**
 * The guides agents can read: `guides/<topic>.mdx` with `title`/`summary` frontmatter, named by
 * audience (`agent-*` for writing replies, `user-*` for the user manual).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../base/frontmatter.ts";
import { answerAboutBotdepot } from "./prompts.ts";

interface GuideSummary {
  topic: string;
  title: string;
  summary: string;
}

interface GuideDocument extends GuideSummary {
  content: string;
}

/** Non-secret live server and session facts appended to the `user-*` guides. */
export interface ManualRuntimeContext {
  launchEnabled: boolean;
  agents: string[];
  tls: boolean;
  loopbackOnly: boolean;
  /** Config directory (`config.yaml`, `tls/`, `server.json`), `~`-shortened. */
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
      acceptedAttachments: boolean;
    };
  };
}

/** Format live non-secret instance and session capabilities as a Markdown section. */
export function formatManualContext(ctx: ManualRuntimeContext): string {
  const lines = [
    "## Current BotDepot instance",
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
        f.acceptedAttachments && "file/image attachments",
      ].filter((v): v is string => Boolean(v));
      const unsupported = [
        !f.canSteer && "steering",
        !f.canFork && "fork/rewind",
        !f.canRestore && "session resume/continue",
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
 * Directory of `<topic>.mdx` guide files beside this module: `src/server/prompts/guides/` from source,
 * `dist/guides/` from the bundled `dist/server.js` (copied by `vite.server.config.ts`). Built with
 * `path.join`, since Vite would inline a `new URL(..., import.meta.url)` asset.
 */
const GUIDES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "guides");

/** Reads a guide's `title` and `summary` frontmatter and its Markdown body. */
export function parseGuide(topic: string, text: string): GuideDocument {
  const parsed = splitFrontmatter(text);
  if (!parsed) throw new Error(`Guide "${topic}" has no frontmatter`);
  const title = parsed.fields.get("title");
  const summary = parsed.fields.get("summary");
  if (!title || !summary)
    throw new Error(`Guide "${topic}" needs "title" and "summary" in its frontmatter`);
  return { topic, title, summary, content: parsed.body };
}

/** Reads every guide file once, sorted by topic. */
function loadGuides(dir: string): GuideDocument[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".mdx"))
    .map((name) =>
      parseGuide(path.basename(name, ".mdx"), readFileSync(path.join(dir, name), "utf8")),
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
  if (normalized.startsWith("user-") && context) {
    const content = [guide.content, answerAboutBotdepot(), formatManualContext(context)];
    return { ...guide, content: content.join("\n\n") };
  }
  return guide;
}
