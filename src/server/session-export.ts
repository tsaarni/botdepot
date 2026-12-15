/** Export a session timeline as portable Markdown, bundled in a ZIP with diagram and file assets when present. */
import path from "node:path";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type {
  ArtifactEntry,
  PromptAttachment,
  PromptReference,
  TimelineItem,
  ToolCallState,
} from "../protocol/ws-ui.ts";
import { loadSessionRawFile } from "./files.ts";
import { detectLanguage } from "./highlight.ts";
import type { SessionFileProvider } from "./host-rpc.ts";
import { diagramPictureFile } from "./picture.ts";
import type { PictureFormat } from "./picture-file.ts";
import { formatLinesReference } from "./prompt-references.ts";
import { readArtifactData, readAttachment } from "./store.ts";
import type { PictureTheme } from "./theme-values.ts";
import { createZip, type ZipEntry } from "./zip.ts";

const MAX_EXCERPT_BYTES = 256 * 1024;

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

export interface SessionExportResult {
  filename: string;
  contentType: string;
  data: Buffer;
}

function isCompiledDiagram(value: unknown): value is CompiledDiagram {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodes" in value &&
    Array.isArray((value as CompiledDiagram).nodes) &&
    "ok" in value &&
    (value as CompiledDiagram).ok === true
  );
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
  const heading = attrs.caption
    ? `**${attrs.caption}** (\`${filePath}${lineLabel ? `#${lineLabel}` : ""}\`)`
    : `\`${filePath}${lineLabel ? `#${lineLabel}` : ""}\``;

  if (!provider) return heading;
  try {
    const res = await provider.read(filePath, MAX_EXCERPT_BYTES);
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
      if (entry && entry.kind === "diagram" && isCompiledDiagram(entry.compiled)) {
        try {
          const pic = await renderDiagram(entry.compiled, options.theme, options.diagramFormat);
          const relPath = assets.add(
            `diagram:${ownerSessionId}:${id}`,
            `${id}.${pic.extension}`,
            pic.data,
          );
          imageLine = `![${escapeAlt(caption)}](${relPath})`;
        } catch {
          // Leave caption fallback if rendering fails.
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
      const quoted = ref.text
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      blocks.push(quoted);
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
      const thought = item.text
        .trim()
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      lines.push(thought);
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

interface ExportTurn {
  userMessage?: Extract<TimelineItem, { kind: "user_message" }>;
  /** Work the agent did on its own after a turn ended, without a prompt. */
  background: boolean;
  steps: TimelineItem[];
  finalMessage?: Extract<TimelineItem, { kind: "agent_message" }>;
  notices: Extract<TimelineItem, { kind: "notice" }>[];
}

/**
 * Group timeline items into turns matching the UI's fold semantics (final message after last tool
 * call). Agent items after a `turn_end` and before the next prompt form a background turn.
 */
function groupForExport(items: TimelineItem[]): ExportTurn[] {
  const raw: Array<{
    userMessage?: Extract<TimelineItem, { kind: "user_message" }>;
    background: boolean;
    ended: boolean;
    rest: TimelineItem[];
  }> = [];

  for (const item of items) {
    const current = raw.at(-1);
    if (item.kind === "user_message") {
      raw.push({ userMessage: item, background: false, ended: false, rest: [] });
    } else if (item.kind === "turn_end") {
      if (current) current.ended = true;
    } else if (!current || (current.ended && item.kind !== "notice")) {
      raw.push({ background: Boolean(current), ended: false, rest: [item] });
    } else {
      current.rest.push(item);
    }
  }

  return raw.map((r) => {
    const notices: Extract<TimelineItem, { kind: "notice" }>[] = [];
    const nonNotices: TimelineItem[] = [];
    for (const item of r.rest) {
      if (item.kind === "notice") notices.push(item);
      else nonNotices.push(item);
    }
    let finalMessage: Extract<TimelineItem, { kind: "agent_message" }> | undefined;
    let finalIndex = -1;
    for (let i = nonNotices.length - 1; i >= 0; i--) {
      const item = nonNotices[i];
      if (item.kind === "agent_thought") continue;
      if (item.kind === "agent_message") {
        finalMessage = item;
        finalIndex = i;
      }
      break;
    }
    const steps =
      finalIndex >= 0
        ? [...nonNotices.slice(0, finalIndex), ...nonNotices.slice(finalIndex + 1)]
        : nonNotices;
    return { userMessage: r.userMessage, background: r.background, steps, finalMessage, notices };
  });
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

  const turns = groupForExport(source.items);
  for (const turn of turns) {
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

    if (options.includeSteps && turn.steps.length > 0) {
      const stepsBlock = formatStepsBlock(turn.steps);
      if (stepsBlock) sections.push(stepsBlock);
    }

    if (turn.finalMessage?.text.trim()) {
      const msg = turn.finalMessage;
      const ownerId = msg.from?.sessionId ?? source.id;
      const speaker =
        msg.from && msg.from.sessionId !== source.id
          ? msg.from.agentName
            ? `${msg.from.name} (${msg.from.agentName})`
            : msg.from.name
          : agentLabel;
      const body = await rewriteMdx(msg.text, ownerId, source, assets, options);
      if (body) sections.push(`## ${speaker}\n\n${body}`);
    }

    for (const notice of turn.notices) {
      const kind =
        notice.severity === "error"
          ? "CAUTION"
          : notice.severity === "warning"
            ? "WARNING"
            : "NOTE";
      const quoted = notice.message
        .trim()
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      sections.push(`> [!${kind}]\n${quoted}`);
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
