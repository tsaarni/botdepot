/** Export a session timeline as portable Markdown with its pictures and files beside it, as a flat list of files. */
import path from "node:path";
import { isSvgDiagram } from "../../diagram-next/svg-diagram.ts";
import type {
  ArtifactEntry,
  NoticeSeverity,
  PromptAttachment,
  PromptReference,
  TimelineItem,
  ToolCallState,
} from "../../protocol/ws-ui.ts";
import { figureTitle } from "../../shared/figure-title.ts";
import { groupTimelineIntoTurns } from "../../shared/turns.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import { readArtifactData, readAttachment } from "../base/session-files.ts";
import { dataReader } from "../documents/chart-data.ts";
import { diagramPictureFile } from "../documents/diagram-picture.ts";
import { loadSessionFileView, loadSessionRawFile } from "../documents/files.ts";
import { detectLanguage } from "../documents/highlight.ts";
import { withPageKit } from "../documents/page-kit.ts";
import { withPagePolicy } from "../documents/page-policy.ts";
import type { PictureFormat } from "../documents/picture-file.ts";
import type { PictureTheme } from "../documents/theme-values.ts";
import { formatLinesReference, formatPageContextReference } from "../prompts/prompt-references.ts";
import { createZip } from "./zip.ts";

const MAX_EXCERPT_BYTES = 256 * 1024;

type AgentMessage = Extract<TimelineItem, { kind: "agent_message" }>;

/** What a session export reads: the session's timeline, artifacts, attachments, and files. */
export interface SessionExportSource {
  id: string;
  title: string;
  agentName?: string;
  command: string;
  displayCwd: string;
  items: TimelineItem[];
  getArtifact: (id: string, fromSessionId?: string) => ArtifactEntry | undefined;
  readArtifactBytes?: (sessionId: string, id: string) => Buffer | null;
  readAttachmentBytes?: (sessionId: string, id: string) => Buffer | null;
  fileProvider?: SessionFileProvider | null;
}

export interface SessionExportOptions {
  /** `auto` writes each diagram in both themes, shown by the reader's color scheme. */
  theme: PictureTheme | "auto";
  diagramFormat: PictureFormat;
  includeSteps: boolean;
  /** Optional override for tests. */
  renderDiagram?: (
    diagram: Pick<ArtifactEntry, "compiled" | "source">,
    theme: PictureTheme,
    format: PictureFormat,
  ) => Promise<{ data: Buffer; extension: string }>;
  now?: Date;
}

/** A file of an export, by its name in the flat list. */
export interface ExportFile {
  name: string;
  data: Buffer;
}

/**
 * A session export: `<slug>.md` first, then each asset as `<slug>_<name>`, which sorts after the
 * Markdown in a file listing. The Markdown links the assets relatively.
 */
export interface SessionExport {
  slug: string;
  files: ExportFile[];
}

/** An export as one download: the Markdown alone, or a ZIP with the files in a `<slug>/` folder. */
interface ExportDownload {
  filename: string;
  contentType: string;
  data: Buffer;
}

/** URL/filename-safe slug from a session title, falling back to `fallback`. */
export function exportSlug(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function safeAssetName(raw: string): string {
  const base = path.basename(raw).replace(/[^a-zA-Z0-9._-]+/g, "-");
  return base.replace(/^-+/, "") || "file";
}

/** `text`, trimmed, as a Markdown blockquote. */
function quote(text: string): string {
  return text.trim().replace(/^/gm, "> ");
}

const NOTICE_ALERTS: Record<NoticeSeverity, string> = {
  error: "CAUTION",
  warning: "WARNING",
  info: "NOTE",
};

/** Pick a backtick fence longer than any backtick run inside `code`. */
function codeFence(code: string): string {
  let max = 2;
  for (const m of code.matchAll(/`+/g)) {
    if (m[0].length > max) max = m[0].length;
  }
  return "`".repeat(max + 1);
}

/** Parse simple HTML/JSX `key="value"` or `key='value'` attributes from a tag head. */
function parseAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    out[m[1]] = m[2] ?? m[3] ?? "";
  }
  return out;
}

/** Split Markdown into alternating non-fenced and fenced-code segments so transforms skip code examples. */
function splitByCodeFences(text: string): Array<{ fenced: boolean; text: string }> {
  const lines = text.split("\n");
  const out: Array<{ fenced: boolean; text: string }> = [];
  let buf: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  const flush = (fenced: boolean) => {
    if (buf.length > 0) {
      out.push({ fenced, text: buf.join("\n") });
      buf = [];
    }
  };

  for (const line of lines) {
    if (!fenceChar) {
      const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (open) {
        flush(false);
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        buf.push(line);
        continue;
      }
      buf.push(line);
    } else {
      buf.push(line);
      const close = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (close.test(line)) {
        flush(true);
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  flush(Boolean(fenceChar));
  return out;
}

/** The asset files of an export, named `<slug>_<name>`, each added once by its key. */
class AssetCollector {
  private readonly entries = new Map<string, Buffer>();
  private readonly byKey = new Map<string, string>();

  private readonly slug: string;

  constructor(slug: string) {
    this.slug = slug;
  }

  /** Add an asset once per `key`; returns the link to it. */
  add(key: string, preferredName: string, data: Buffer): string {
    let name = this.byKey.get(key);
    if (!name) {
      const clean = safeAssetName(preferredName);
      const ext = path.extname(clean);
      const stem = ext ? clean.slice(0, -ext.length) : clean;
      name = `${this.slug}_${clean}`;
      for (let n = 2; this.entries.has(name); n += 1) name = `${this.slug}_${stem}-${n}${ext}`;
      this.entries.set(name, data);
      this.byKey.set(key, name);
    }
    return name;
  }

  files(): ExportFile[] {
    return [...this.entries.entries()].map(([name, data]) => ({ name, data }));
  }
}

async function replaceAsync(
  input: string,
  pattern: RegExp,
  replacer: (match: RegExpExecArray) => Promise<string>,
): Promise<string> {
  const regex = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  let out = "";
  let lastIndex = 0;
  for (let m = regex.exec(input); m !== null; m = regex.exec(input)) {
    out += input.slice(lastIndex, m.index);
    out += await replacer(m);
    lastIndex = m.index + m[0].length;
  }
  out += input.slice(lastIndex);
  return out;
}

/** `text` for a double-quoted HTML attribute. */
function escapeHtmlAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeAlt(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/([[\]])/g, "\\$1");
}

async function renderExcerpt(
  attrs: Record<string, string>,
  provider: SessionFileProvider | null | undefined,
): Promise<string> {
  const filePath = attrs.path;
  if (!filePath) return "";
  const linesAttr = attrs.lines ?? "";
  const rangeMatch = /^(\d+)(?:-(\d+))?$/.exec(linesAttr.trim());
  const start = rangeMatch ? Number(rangeMatch[1]) : undefined;
  const end = rangeMatch ? Number(rangeMatch[2] ?? rangeMatch[1]) : undefined;
  const lineLabel =
    start !== undefined ? (end && end !== start ? `L${start}-${end}` : `L${start}`) : "";
  const at = attrs.diff ? ` changes ${attrs.diff}` : attrs.rev ? ` at ${attrs.rev}` : "";
  const heading = attrs.caption
    ? `**${attrs.caption}** (\`${filePath}${at}${lineLabel ? `#${lineLabel}` : ""}\`)`
    : `\`${filePath}${at}${lineLabel ? `#${lineLabel}` : ""}\``;

  if (!provider) return heading;
  try {
    if (attrs.diff) {
      const view = await loadSessionFileView("", provider, {
        path: filePath,
        diff: attrs.diff,
        startLine: start,
        endLine: end,
      });
      if (view.kind !== "code") return heading;
      const sign = { add: "+", remove: "-" } as const;
      const body = view.lines
        .map(
          (line) =>
            `${line.change ? sign[line.change] : " "}${line.tokens.map((t) => t.content).join("")}`,
        )
        .join("\n");
      const fence = codeFence(body);
      return `${heading}\n\n${fence}diff\n${body}\n${fence}`;
    }
    const res = attrs.rev
      ? await provider.readAt(filePath, attrs.rev, MAX_EXCERPT_BYTES)
      : await provider.read(filePath, MAX_EXCERPT_BYTES);
    const allLines = Buffer.from(res.data).toString("utf8").split("\n");
    const slice =
      start !== undefined
        ? allLines.slice(Math.max(0, start - 1), end !== undefined ? end : start)
        : allLines;
    const body = slice.join("\n").replace(/\n+$/, "");
    const lang = detectLanguage(filePath);
    const fence = codeFence(body);
    return `${heading}\n\n${fence}${lang}\n${body}\n${fence}`;
  } catch {
    // The file may be gone or its host offline; the export still names it.
    return heading;
  }
}

/** A path into the session's workspace rather than a URL or an artifact reference. */
function isWorkspacePath(target: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith("//");
}

/**
 * Each `[label](path)` to a workspace file in `text` as the path in code, after its label when
 * that says more. Inline code spans stay as written.
 */
function codeWorkspaceLinks(text: string): string {
  // Code spans and links in one left-to-right scan, so a code span inside a link label
  // still lets the link match, and a link inside a code span is skipped.
  return text.replace(
    /(`+)[\s\S]*?\1|(?<!!)\[((?:[^\]\\]|\\.)*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (link, ticks: string | undefined, label: string, target: string) => {
      if (ticks || !isWorkspacePath(target) || target.startsWith("#")) return link;
      const plain = label.replace(/`/g, "").trim();
      const file = target.replace(/[?#].*$/, "");
      return !plain || plain === file || plain === path.basename(file)
        ? `\`${target}\``
        : `${label} (\`${target}\`)`;
    },
  );
}

async function rewriteMarkdownSegment(
  segment: string,
  ownerSessionId: string,
  source: SessionExportSource,
  assets: AssetCollector,
  options: SessionExportOptions,
): Promise<string> {
  const readArtifact = source.readArtifactBytes ?? readArtifactData;
  const renderDiagram =
    options.renderDiagram ??
    (async (
      diagram: Pick<ArtifactEntry, "compiled" | "source">,
      theme: PictureTheme,
      format: PictureFormat,
    ) => {
      const readData = dataReader({ sessionId: ownerSessionId, readArtifact });
      const pic = await diagramPictureFile(diagram, theme, format, undefined, readData);
      return { data: Buffer.from(pic.data), extension: format };
    });

  let text = segment;

  // Links to workspace files lead nowhere outside BotDepot, so they become their path as code.
  text = codeWorkspaceLinks(text);

  // 0. ![alt](path) of a workspace image, copied in before later steps add their own asset paths.
  text = await replaceAsync(text, /!\[([^\]]*)\]\(([^)\s]+)\)/g, async (m) => {
    const target = m[2];
    if (!isWorkspacePath(target) || !source.fileProvider) return m[0];
    try {
      const raw = await loadSessionRawFile(source.fileProvider, target);
      if (!raw.mimeType.startsWith("image/")) return m[0];
      const relPath = assets.add(`file:${raw.resolvedPath}`, raw.fileName, raw.data);
      return `![${m[1]}](${relPath})`;
    } catch {
      // Keep the original link when the image cannot be read.
      return m[0];
    }
  });

  // 1. <Diagram id="..." ... /> or <Diagram id="..." ...>...</Diagram>
  text = await replaceAsync(text, /<Diagram\b([^>]*?)(?:\/>|>[\s\S]*?<\/Diagram>)/g, async (m) => {
    const attrs = parseAttrs(m[1]);
    const id = attrs.id;
    if (!id) return "";
    const entry = source.getArtifact(id, ownerSessionId);
    const title = figureTitle(id);
    const caption = attrs.caption;
    const steps = isSvgDiagram(entry?.compiled) ? entry.compiled.steps.map((s) => s.text) : [];

    // As in the chat: the title above the figure and the caption below it.
    let imageLine = `*Diagram: ${title}*`;
    if (entry?.kind === "diagram" && entry.compiled) {
      try {
        const alt = escapeAlt(caption ?? title);
        const add = async (theme: PictureTheme, suffix: string) => {
          const pic = await renderDiagram(entry, theme, options.diagramFormat);
          return assets.add(
            `diagram:${ownerSessionId}:${id}:${theme}`,
            `${id}${suffix}.${pic.extension}`,
            pic.data,
          );
        };
        if (options.theme === "auto") {
          // GitHub and browsers pick the source by the reader's color scheme; an SVG's own
          // media query does not see it inside an <img>.
          const light = await add("light", "");
          const dark = await add("dark", "-dark");
          imageLine = `<picture>\n<source media="(prefers-color-scheme: dark)" srcset="${dark}">\n<img alt="${escapeHtmlAttr(caption ?? title)}" src="${light}">\n</picture>`;
        } else {
          imageLine = `![${alt}](${await add(options.theme, "")})`;
        }
      } catch {
        // A diagram that fails to render exports as its caption.
      }
    }

    const parts = [`**${title}**`, imageLine];
    if (caption) parts.push(`*${caption}*`);
    if (steps.length > 0) parts.push(steps.map((s, i) => `${i + 1}. ${s}`).join("\n"));
    return parts.join("\n\n");
  });

  // 2. ![alt](artifact:<id>) and [label](artifact:<id>)
  text = await replaceAsync(text, /(!?)\[([^\]]*)\]\(artifact:([^)\s]+)\)/g, async (m) => {
    const bang = m[1];
    const label = m[2];
    const id = m[3];
    const entry = source.getArtifact(id, ownerSessionId);
    const data = readArtifact(ownerSessionId, id) ?? readArtifact(source.id, id);
    if (!data) return m[0];
    const ext = entry?.file?.name ? path.extname(entry.file.name) : "";
    const preferred = entry?.file?.name ? `${id}-${entry.file.name}` : `${id}${ext}`;
    const isPage = entry?.kind === "html";
    const relPath = assets.add(
      `artifact:${ownerSessionId}:${id}`,
      preferred,
      isPage ? withPagePolicy(withPageKit(data)) : data,
    );
    const isImage = !isPage && (entry?.kind === "image" || bang === "!");
    return `${isImage ? "!" : ""}[${label || id}](${relPath})`;
  });

  // 3. <FileTree>...</FileTree> -> keep inner list
  text = text.replace(/<FileTree\b[^>]*>([\s\S]*?)<\/FileTree>/g, (_, inner: string) =>
    inner.trim(),
  );

  // 4. <Columns> and <Panel label="...">
  text = text.replace(/<\/?Columns\b[^>]*>/g, "");
  text = text.replace(
    /<Panel\b([^>]*)>([\s\S]*?)<\/Panel>/g,
    (_, rawAttrs: string, inner: string) => {
      const label = parseAttrs(rawAttrs).label;
      const body = inner.trim();
      return label ? `**${label}**\n\n${body}\n\n` : `${body}\n\n`;
    },
  );

  // 5. <Icon ... /> goes, with parentheses around it; <Badge>High</Badge> keeps its label
  text = text.replace(/ ?\(<Icon\b[^>]*\/>\)|<Icon\b[^>]*\/>/g, "");
  text = text.replace(/<\/?Badge\b[^>]*>/g, "");

  // A message's own headings go two levels down, so they stay smaller than the session title and
  // do not read as sections of the transcript.
  text = text.replace(/^(#{1,6})(?=[ \t])/gm, (hashes: string) =>
    "#".repeat(Math.min(6, hashes.length + 2)),
  );

  // <Excerpt path="..." lines="..." caption="..." /> last, so the steps above leave the code it
  // adds alone.
  text = await replaceAsync(text, /<Excerpt\b([^>]*?)\/>/g, async (m) =>
    renderExcerpt(parseAttrs(m[1]), source.fileProvider),
  );

  return text;
}

async function rewriteMarkdown(
  markdown: string,
  ownerSessionId: string,
  source: SessionExportSource,
  assets: AssetCollector,
  options: SessionExportOptions,
): Promise<string> {
  const parts = splitByCodeFences(markdown);
  const out: string[] = [];
  for (const part of parts) {
    if (part.fenced) {
      out.push(part.text);
    } else {
      out.push(await rewriteMarkdownSegment(part.text, ownerSessionId, source, assets, options));
    }
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatReferences(refs: PromptReference[] | undefined): string {
  if (!refs?.length) return "";
  const blocks: string[] = [];
  for (const ref of refs) {
    if (ref.kind === "diagram") {
      const label = ref.label === ref.diagramId ? "" : ` (${ref.label})`;
      blocks.push(`> *Referenced diagram \`${ref.diagramId}\`${label}*`);
    } else if (ref.kind === "lines") {
      blocks.push(formatLinesReference(ref));
    } else if (ref.kind === "page-context") {
      blocks.push(formatPageContextReference(ref));
    } else {
      blocks.push(quote(ref.text));
    }
  }
  return blocks.join("\n\n");
}

function formatAttachments(
  attachments: PromptAttachment[] | undefined,
  sessionId: string,
  source: SessionExportSource,
  assets: AssetCollector,
): string {
  if (!attachments?.length) return "";
  const readAtt = source.readAttachmentBytes ?? readAttachment;
  const lines: string[] = [];
  for (const att of attachments) {
    const data = readAtt(sessionId, att.id);
    if (!data) continue;
    const relPath = assets.add(`attachment:${sessionId}:${att.id}`, att.name || att.id, data);
    if (att.mimeType.startsWith("image/")) {
      lines.push(`![${escapeAlt(att.name)}](${relPath})`);
    } else {
      lines.push(`[${att.name}](${relPath})`);
    }
  }
  return lines.join("\n\n");
}

function formatToolStep(toolCall: ToolCallState): string {
  const status = toolCall.status === "failed" ? " (failed)" : "";
  const detail = toolCall.command
    ? `: \`${toolCall.command.split("\n", 1)[0].trim()}\``
    : toolCall.target
      ? `: \`${toolCall.target.displayPath}\``
      : "";
  return `- **${toolCall.title}**${status}${detail}`;
}

function formatStepsBlock(steps: TimelineItem[]): string {
  const lines: string[] = [];
  for (const item of steps) {
    if (item.kind === "agent_thought" && item.text.trim()) {
      lines.push(quote(item.text));
    } else if (item.kind === "agent_message" && item.text.trim()) {
      lines.push(item.text.trim());
    } else if (item.kind === "tool_call") {
      lines.push(formatToolStep(item.toolCall));
    }
  }
  if (lines.length === 0) return "";
  const toolCount = steps.filter((s) => s.kind === "tool_call").length;
  const thoughtCount = steps.filter((s) => s.kind === "agent_thought" && s.text.trim()).length;
  const parts: string[] = [];
  if (thoughtCount > 0) parts.push(thoughtCount === 1 ? "1 thought" : `${thoughtCount} thoughts`);
  if (toolCount > 0) parts.push(toolCount === 1 ? "1 tool call" : `${toolCount} tool calls`);
  const summary = parts.length > 0 ? `Work steps (${parts.join(", ")})` : "Work steps";
  return `<details>\n<summary>${summary}</summary>\n\n${lines.join("\n\n")}\n\n</details>`;
}

function formatDateStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Export a session as portable Markdown and the pictures and files it shows. Diagrams that fail
 * to render and files that cannot be read export as their caption or original link.
 */
export async function exportSession(
  source: SessionExportSource,
  options: SessionExportOptions,
): Promise<SessionExport> {
  const now = options.now ?? new Date();
  const slug = exportSlug(source.title, source.id);
  const assets = new AssetCollector(slug);
  const agentLabel = source.agentName ?? source.command;

  const sections: string[] = [];
  sections.push(
    [
      `# ${source.title}`,
      "",
      `- **Agent:** ${agentLabel}`,
      `- **Directory:** \`${source.displayCwd}\``,
      `- **Exported:** ${formatDateStamp(now)}`,
    ].join("\n"),
  );

  // The speaker of the turn's last message block, which the next block by the same speaker skips.
  let lastSpeaker: string | undefined;
  /**
   * An agent message's text, after `**<speaker>**` unless `lastSpeaker` names the same one;
   * undefined when it has no text.
   */
  const messageBlock = async (msg: AgentMessage) => {
    if (!msg.text.trim()) return undefined;
    const ownerId = msg.from?.sessionId ?? source.id;
    const fromOther = msg.from && msg.from.sessionId !== source.id;
    const sender = fromOther
      ? msg.from?.agentName
        ? `${msg.from.name} (${msg.from.agentName})`
        : msg.from?.name
      : agentLabel;
    const to = msg.from?.to ?? (fromOther ? agentLabel : undefined);
    const speaker = to ? `${sender} → ${to}` : sender;
    const body = await rewriteMarkdown(msg.text, ownerId, source, assets, options);
    if (!body) return undefined;
    const same = speaker === lastSpeaker;
    lastSpeaker = speaker;
    return same ? body : `**${speaker}**\n\n${body}`;
  };

  // Reads as the chat: each prompt quoted under its sender, the replies under their speaker, and
  // a rule before each turn.
  for (const turn of groupTimelineIntoTurns(source.items, false, source.id)) {
    const parts: string[] = [];
    const u = turn.userMessage;
    lastSpeaker = undefined;

    if (u) {
      const prompt = [`**${u.fromSession ? `User (via ${u.fromSession.name})` : "User"}**`];
      const refs = formatReferences(u.references);
      if (refs) prompt.push(refs);
      if (u.text.trim()) prompt.push(u.text.trim());
      const atts = formatAttachments(u.attachments, source.id, source, assets);
      if (atts) prompt.push(atts);
      parts.push(quote(prompt.join("\n\n")));
    }
    const wake = turn.incoming && (await messageBlock(turn.incoming));
    if (wake) parts.push(wake);

    // Messages to other sessions and the final reply show in full, so the steps leave them out.
    // A turn without a final reply, such as the one exporting itself, shows all its messages.
    const replies: (AgentMessage | undefined)[] = turn.finalMessage
      ? [...turn.sent, turn.finalMessage]
      : turn.steps.filter((item): item is AgentMessage => item.kind === "agent_message");
    const steps = turn.steps.filter((item) => !(replies as TimelineItem[]).includes(item));
    if (options.includeSteps && steps.length > 0) {
      const stepsBlock = formatStepsBlock(steps);
      if (stepsBlock) parts.push(stepsBlock);
    }

    for (const msg of replies) {
      const block = msg && (await messageBlock(msg));
      if (block) parts.push(block);
    }

    // Info notices (team joins, new conversations) are chat bookkeeping; problems stay.
    for (const notice of [...turn.steps, ...turn.notices]) {
      if (notice.kind === "notice" && notice.severity !== "info") {
        parts.push(`> [!${NOTICE_ALERTS[notice.severity]}]\n${quote(notice.message)}`);
      }
    }
    if (parts.length > 0) sections.push(parts.join("\n\n"));
  }

  const markdown = `${sections.join("\n\n---\n\n")}\n`;
  return {
    slug,
    files: [{ name: `${slug}.md`, data: Buffer.from(markdown, "utf8") }, ...assets.files()],
  };
}

/** An export as one download: `<slug>.md` when it has no assets, else `<slug>.zip`. */
export function exportDownload(exported: SessionExport, now = new Date()): ExportDownload {
  const [markdown, ...assets] = exported.files;
  if (markdown && assets.length === 0) {
    return {
      filename: markdown.name,
      contentType: "text/markdown; charset=utf-8",
      data: markdown.data,
    };
  }
  const entries = exported.files.map((f) => ({ path: `${exported.slug}/${f.name}`, data: f.data }));
  return {
    filename: `${exported.slug}.zip`,
    contentType: "application/zip",
    data: createZip(entries, now),
  };
}
