/** Export a session timeline as portable Markdown, bundled in a ZIP with diagram and file assets when present. */
import path from "node:path";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type {
  ArtifactEntry,
  NoticeSeverity,
  PromptAttachment,
  PromptReference,
  TimelineItem,
  ToolCallState,
} from "../protocol/ws-ui.ts";
import { groupTimelineIntoTurns } from "../shared/turns.ts";
import { loadSessionFileView, loadSessionRawFile } from "./files.ts";
import { detectLanguage } from "./highlight.ts";
import type { SessionFileProvider } from "./host-rpc.ts";
import { diagramPictureFile } from "./picture.ts";
import type { PictureFormat } from "./picture-file.ts";
import { formatLinesReference } from "./prompt-references.ts";
import { readArtifactData, readAttachment } from "./store.ts";
import type { PictureTheme } from "./theme-values.ts";
import { createZip, type ZipEntry } from "./zip.ts";

const MAX_EXCERPT_BYTES = 256 * 1024;

interface SessionExportSource {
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

interface SessionExportOptions {
  theme: PictureTheme;
  diagramFormat: PictureFormat;
  includeSteps: boolean;
  /** Optional override for tests. */
  renderDiagram?: (
    diagram: CompiledDiagram,
    theme: PictureTheme,
    format: PictureFormat,
  ) => Promise<{ data: Buffer; extension: string }>;
  now?: Date;
}

interface SessionExportResult {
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

class AssetCollector {
  private readonly entries = new Map<string, Buffer>();
  private readonly byKey = new Map<string, string>();

  add(key: string, preferredName: string, data: Buffer): string {
    const existing = this.byKey.get(key);
    if (existing) return existing;

    const clean = safeAssetName(preferredName);
    const ext = path.extname(clean);
    const stem = ext ? clean.slice(0, -ext.length) : clean;
    let candidate = `assets/${clean}`;
    let n = 2;
    while (this.entries.has(candidate)) {
      candidate = `assets/${stem}-${n}${ext}`;
      n += 1;
    }
    this.entries.set(candidate, data);
    this.byKey.set(key, candidate);
    return candidate;
  }

  toZipEntries(): ZipEntry[] {
    return [...this.entries.entries()].map(([p, data]) => ({ path: p, data }));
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

function escapeAlt(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/([[\]])/g, "\\$1");
}

function extractSteps(inner: string): string[] {
  const steps: string[] = [];
  for (const m of inner.matchAll(/<Step\b[^>]*>([\s\S]*?)<\/Step>/g)) {
    const body = m[1].trim();
    if (body) steps.push(body);
  }
  return steps;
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

async function rewriteMdxSegment(
  segment: string,
  ownerSessionId: string,
  source: SessionExportSource,
  assets: AssetCollector,
  options: SessionExportOptions,
): Promise<string> {
  const renderDiagram =
    options.renderDiagram ??
    (async (diagram: CompiledDiagram, theme: PictureTheme, format: PictureFormat) => {
      const pic = await diagramPictureFile(diagram, theme, format);
      return { data: Buffer.from(pic.data), extension: format };
    });
  const readArtifact = source.readArtifactBytes ?? readArtifactData;

  let text = segment;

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
  text = await replaceAsync(
    text,
    /<Diagram\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Diagram>)/g,
    async (m) => {
      const attrs = parseAttrs(m[1]);
      const inner = m[2] ?? "";
      const id = attrs.id;
      if (!id) return "";
      const entry = source.getArtifact(id, ownerSessionId);
      const caption = attrs.caption ?? entry?.caption ?? id;
      const steps = inner ? extractSteps(inner) : [];

      let imageLine = `*Diagram: ${caption}*`;
      if (entry?.kind === "diagram" && entry.compiled) {
        try {
          const pic = await renderDiagram(
            entry.compiled as CompiledDiagram,
            options.theme,
            options.diagramFormat,
          );
          const relPath = assets.add(
            `diagram:${ownerSessionId}:${id}`,
            `${id}.${pic.extension}`,
            pic.data,
          );
          imageLine = `![${escapeAlt(caption)}](${relPath})`;
        } catch {
          // A diagram that fails to render exports as its caption.
        }
      }

      if (steps.length === 0) return imageLine;
      const stepLines = steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
      return `${imageLine}\n\n${stepLines}`;
    },
  );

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
    const relPath = assets.add(`artifact:${ownerSessionId}:${id}`, preferred, data);
    const isImage = entry?.kind === "image" || bang === "!";
    return `${isImage ? "!" : ""}[${label || entry?.caption || id}](${relPath})`;
  });

  // 3. <Excerpt path="..." lines="..." caption="..." />
  text = await replaceAsync(text, /<Excerpt\b([^>]*?)\/>/g, async (m) =>
    renderExcerpt(parseAttrs(m[1]), source.fileProvider),
  );

  // 4. <FileTree>...</FileTree> -> keep inner list
  text = text.replace(/<FileTree\b[^>]*>([\s\S]*?)<\/FileTree>/g, (_, inner: string) =>
    inner.trim(),
  );

  // 5. <Columns> and <Panel label="...">
  text = text.replace(/<\/?Columns\b[^>]*>/g, "");
  text = text.replace(
    /<Panel\b([^>]*)>([\s\S]*?)<\/Panel>/g,
    (_, rawAttrs: string, inner: string) => {
      const label = parseAttrs(rawAttrs).label;
      const body = inner.trim();
      return label ? `#### ${label}\n\n${body}` : body;
    },
  );

  // 6. <Icon ... /> and <SessionStatus ... />
  text = text.replace(/<Icon\b[^>]*\/>/g, "");
  text = text.replace(/<SessionStatus\b([^>]*)\/>/g, (_, rawAttrs: string) => {
    const status = parseAttrs(rawAttrs).status;
    return status ? `\`${status}\`` : "";
  });

  return text;
}

async function rewriteMdx(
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
      out.push(await rewriteMdxSegment(part.text, ownerSessionId, source, assets, options));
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
 * Export a session as portable Markdown. Returns a `.md` file when there are no images or file
 * assets, or a `.zip` archive containing `<slug>.md` and `assets/` otherwise.
 */
export async function exportSessionMarkdown(
  source: SessionExportSource,
  options: SessionExportOptions,
): Promise<SessionExportResult> {
  const now = options.now ?? new Date();
  const slug = exportSlug(source.title, source.id);
  const assets = new AssetCollector();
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

  /** A `## <speaker>` section for an agent message; undefined when it has no text. */
  const messageSection = async (msg: Extract<TimelineItem, { kind: "agent_message" }>) => {
    if (!msg.text.trim()) return undefined;
    const ownerId = msg.from?.sessionId ?? source.id;
    const speaker =
      msg.from && msg.from.sessionId !== source.id
        ? msg.from.agentName
          ? `${msg.from.name} (${msg.from.agentName})`
          : msg.from.name
        : msg.from?.to
          ? `${agentLabel} to ${msg.from.to}`
          : agentLabel;
    const body = await rewriteMdx(msg.text, ownerId, source, assets, options);
    return body ? `## ${speaker}\n\n${body}` : undefined;
  };

  for (const turn of groupTimelineIntoTurns(source.items, false, source.id)) {
    if (turn.userMessage) {
      const u = turn.userMessage;
      const heading = u.fromSession ? `## User (via ${u.fromSession.name})` : "## User";
      const parts = [heading];
      const refs = formatReferences(u.references);
      if (refs) parts.push(refs);
      if (u.text.trim()) parts.push(u.text.trim());
      const atts = formatAttachments(u.attachments, source.id, source, assets);
      if (atts) parts.push(atts);
      sections.push(parts.join("\n\n"));
    }
    if (turn.background) sections.push("## Background activity");
    const wake = turn.incoming && (await messageSection(turn.incoming));
    if (wake) sections.push(wake);

    // Messages to other sessions and the final reply show as sections, so the steps leave them out.
    const replies = [...turn.sent, turn.finalMessage];
    const steps = turn.steps.filter((item) => !(replies as TimelineItem[]).includes(item));
    if (options.includeSteps && steps.length > 0) {
      const stepsBlock = formatStepsBlock(steps);
      if (stepsBlock) sections.push(stepsBlock);
    }

    for (const msg of replies) {
      const section = msg && (await messageSection(msg));
      if (section) sections.push(section);
    }

    for (const notice of [...turn.steps, ...turn.notices]) {
      if (notice.kind === "notice") {
        sections.push(`> [!${NOTICE_ALERTS[notice.severity]}]\n${quote(notice.message)}`);
      }
    }
  }

  const markdown = `${sections.join("\n\n---\n\n")}\n`;
  const assetEntries = assets.toZipEntries();

  if (assetEntries.length === 0) {
    return {
      filename: `${slug}.md`,
      contentType: "text/markdown; charset=utf-8",
      data: Buffer.from(markdown, "utf8"),
    };
  }

  const zipData = createZip([{ path: `${slug}.md`, data: markdown }, ...assetEntries], now);
  return {
    filename: `${slug}.zip`,
    contentType: "application/zip",
    data: zipData,
  };
}
