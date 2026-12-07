/** Format attached chat quotes and diagram element picks into clear plain-text context for ACP prompts. */
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type { ArtifactEntry, PromptReference } from "../protocol/ws-ui.ts";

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

/** Escape double quotes for an XML-style attribute value. */
export function escapeXmlAttr(value: string): string {
  return value.replaceAll('"', "&quot;");
}

/** Escape literal closing tags inside a message body so they cannot end the wrapper early. */
export function escapeClosingTag(body: string, tag: string): string {
  return body.replace(new RegExp(`</${tag}>`, "gi"), (match) => `<\\/${match.slice(2)}`);
}

/**
 * Wrap a cross-session message in `<message from="..." session="..." role="agent|user">`. `to`
 * marks team chat traffic addressed to someone other than the reading agent.
 */
export function formatMessage(
  from: string,
  sessionId: string,
  role: "agent" | "user",
  body: string,
  to?: string,
): string {
  const toAttr = to ? ` to="${escapeXmlAttr(to)}"` : "";
  return `<message from="${escapeXmlAttr(from)}" session="${escapeXmlAttr(sessionId)}" role="${role}"${toAttr}>\n${escapeClosingTag(body, "message")}\n</message>`;
}

/** Wrap a message from another agent in `<message from="..." session="..." role="agent">`. */
export function formatAgentMessage(from: string, sessionId: string, body: string): string {
  return formatMessage(from, sessionId, "agent", body);
}

function formatQuoteReference(ref: Extract<PromptReference, { kind: "quote" }>): string {
  if (ref.author && ref.fromSessionId) {
    return formatAgentMessage(ref.author, ref.fromSessionId, ref.text);
  }
  const quoted = ref.text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `[Quoted from ${SOURCE_LABELS[ref.source]}]\n${quoted}`;
}

/**
 * Attach formatted reference headers to `text` for the ACP agent.
 * When `text` starts with a `/slash` command, keep the command on the first line so ACP
 * slash-command detection still triggers.
 */
export function formatPromptWithReferences(
  text: string,
  references: PromptReference[] | undefined,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  if (!references?.length) return text;
  const blocks = references.map((ref) =>
    ref.kind === "diagram"
      ? formatDiagramReference(ref, artifacts, lookupForeign)
      : formatQuoteReference(ref),
  );
  const header = blocks.join("\n\n");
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
 * Format a user prompt forwarded from a host session into a guest session.
 * Attached references appear first, followed by the user's message wrapped in
 * `<message from="user" session="<hostSessionId>" role="user">`.
 */
export function formatGuestUserPrompt(
  hostSessionId: string,
  text: string,
  references: PromptReference[] | undefined,
  artifacts: Map<string, ArtifactEntry>,
  lookupForeign?: ForeignArtifactLookup,
): string {
  const refHeader = formatPromptWithReferences("", references, artifacts, lookupForeign);
  const userBlock = formatMessage("user", hostSessionId, "user", text);
  return refHeader ? `${refHeader}\n\n${userBlock}` : userBlock;
}
