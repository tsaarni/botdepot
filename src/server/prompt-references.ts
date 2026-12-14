/** Format attached chat quotes, quoted file lines, and diagram or diagram element picks into clear plain-text context for ACP prompts. */
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type { ArtifactEntry, PromptReference } from "../protocol/ws-ui.ts";
import { escapeFrameTags, formatPost } from "../shared/team-frame.ts";

function isCompiledDiagram(value: unknown): value is CompiledDiagram {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodes" in value &&
    Array.isArray((value as CompiledDiagram).nodes)
  );
}

const SOURCE_LABELS: Record<Extract<PromptReference, { kind: "quote" }>["source"], string> = {
  reply: "earlier reply",
  prompt: "earlier prompt",
  thought: "agent thought",
  tool: "tool output",
};

/** Optional lookup for artifacts belonging to another session (e.g. a guest's diagram). */
export type ForeignArtifactLookup = (
  sessionId: string,
  diagramId: string,
) => ArtifactEntry | undefined;

function formatDiagramReference(
  ref: Extract<PromptReference, { kind: "diagram" }>,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  const entry =
    (ref.fromSessionId && lookupForeign
      ? lookupForeign(ref.fromSessionId, ref.diagramId)
      : undefined) ?? artifacts.get(ref.diagramId);
  const revPart = entry ? ` (rev ${entry.rev})` : "";
  if (ref.elementId === undefined) {
    const caption = ref.label === ref.diagramId ? "" : ` caption="${ref.label}"`;
    return `[Referenced diagram: id="${ref.diagramId}"${revPart}, whole diagram${caption}]`;
  }
  if (entry && isCompiledDiagram(entry.compiled)) {
    const diagram = entry.compiled;
    const node = diagram.nodes.find((n) => n.id === ref.elementId);
    if (node) {
      const label = node.label || ref.label;
      return `[Referenced diagram: id="${ref.diagramId}"${revPart}, node id="${ref.elementId}" label="${label}"]`;
    }
    const edge = diagram.edges.find((e) => e.id === ref.elementId);
    if (edge) {
      const labelText = edge.labels
        .map((l) => l.lines.map((line) => line.text).join(" "))
        .filter(Boolean)
        .join(" / ");
      const label = labelText || edge.ariaLabel || ref.label;
      const ends = edge.ends ? ` (${edge.ends[0]} -> ${edge.ends[1]})` : "";
      return `[Referenced diagram: id="${ref.diagramId}"${revPart}, edge id="${ref.elementId}" label="${label}"${ends}]`;
    }
    const enclosure = diagram.enclosures.find((e) => e.id === ref.elementId);
    if (enclosure) {
      const label = enclosure.title?.text || ref.label;
      return `[Referenced diagram: id="${ref.diagramId}"${revPart}, enclosure id="${ref.elementId}" label="${label}"]`;
    }
    const frame = diagram.frames.find((f) => f.id === ref.elementId);
    if (frame) {
      const label =
        [frame.tab?.line.text, frame.title?.text].filter(Boolean).join(" ") || ref.label;
      return `[Referenced diagram: id="${ref.diagramId}"${revPart}, frame id="${ref.elementId}" label="${label}"]`;
    }
  }
  return `[Referenced diagram: id="${ref.diagramId}"${revPart}, element id="${ref.elementId}" label="${ref.label}"]`;
}

function formatQuoteReference(ref: Extract<PromptReference, { kind: "quote" }>): string {
  const quoted = ref.text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `[Quoted from ${ref.author ?? SOURCE_LABELS[ref.source]}]\n${quoted}`;
}

/** Lines or characters quoted from a file, fenced with more backticks than any run inside the text. */
export function formatLinesReference(ref: Extract<PromptReference, { kind: "lines" }>): string {
  const { startLine, endLine, startColumn, endColumn } = ref;
  const columns = startColumn !== undefined && endColumn !== undefined;
  const range = !columns
    ? startLine === endLine
      ? `line ${startLine}`
      : `lines ${startLine}-${endLine}`
    : startLine === endLine
      ? `line ${startLine}, columns ${startColumn}-${endColumn}`
      : `line ${startLine} column ${startColumn} to line ${endLine} column ${endColumn}`;
  const longestRun = Math.max(0, ...(ref.text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `[Quoted ${range} of ${ref.path}]\n${fence}\n${ref.text}\n${fence}`;
}

function formatReference(
  ref: PromptReference,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  switch (ref.kind) {
    case "diagram":
      return formatDiagramReference(ref, artifacts, lookupForeign);
    case "lines":
      return formatLinesReference(ref);
    case "quote":
      return formatQuoteReference(ref);
  }
}

/**
 * Attach formatted reference headers to `text` for the ACP agent. Quotes and diagram labels may
 * hold agent-written text, so team chat frame tags in them are escaped. When `text` starts with a `/slash` command, keep the command on the first line so ACP
 * slash-command detection still triggers.
 */
export function formatPromptWithReferences(
  text: string,
  references: PromptReference[] | undefined,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  if (!references?.length) return text;
  const blocks = references.map((ref) => formatReference(ref, artifacts, lookupForeign));
  const header = escapeFrameTags(blocks.join("\n\n"));
  if (!text) return header;
  if (text.startsWith("/")) {
    const nl = text.indexOf("\n");
    if (nl < 0) return `${text}\n\n${header}`;
    const firstLine = text.slice(0, nl);
    const rest = text.slice(nl + 1);
    return rest ? `${firstLine}\n\n${header}\n\n${rest}` : `${firstLine}\n\n${header}`;
  }
  return `${header}\n\n${text}`;
}

/**
 * A prompt the user of session `sessionId` addressed to the guest `to` (`@name`), as a
 * `botdepot-team-msg` frame from `user` with its attached references inside.
 */
export function formatGuestUserPrompt(
  sessionId: string,
  to: string,
  text: string,
  references: PromptReference[] | undefined,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  return formatPost({
    from: "user",
    sessionId,
    to,
    body: formatPromptWithReferences(text, references, artifacts, lookupForeign),
  });
}
